/**
 * Balances with carry-forward counted once (option A of the 28 Nov 2026 bug
 * sweep, docs/EMPLOYEE_WORKFLOW_IMPROVEMENTS.md).
 *
 * A monthly invoice shows earlier unpaid months as `carryForward` inside its
 * `totalAmount`, so the tenant sees one figure to pay. But that debt still
 * belongs to the earlier invoices, which stay open until paid. So:
 *   • an invoice's OWN charges are `totalAmount − carryForward`;
 *   • sums across invoices (lists, reminders, dashboards) use each invoice's
 *     own balance — counting the carried part again would double it;
 *   • paying an invoice pays the months it carried first (oldest first), then
 *     its own charges. It is "paid" once its own charges are covered.
 *
 * Framework-free so the rules can be unit-tested.
 */

import { currentTenantInvoices, stripBillingPeriodSuffix } from "@/lib/allocation";
import { toBillingYm } from "@/lib/billingPeriods";

export interface BalanceInvoice {
    id: string;
    unitId?: string;
    tenantEmail?: string;
    status?: string;
    totalAmount?: number;
    amountPaid?: number;
    carryForward?: number;
    billingPeriod?: string;
    billingYm?: string;
    createdAt?: string;
    masterInvoiceId?: string;
}

const isOpen = (inv: { status?: string }) => inv.status === "unpaid" || inv.status === "pending";

/** The invoice's own charges: its total without the earlier months it shows (a credit carry-forward stays netted). */
export function ownCharges(inv: Pick<BalanceInvoice, "totalAmount" | "carryForward">): number {
    return Math.max(0, Number(inv.totalAmount || 0) - Math.max(0, Number(inv.carryForward || 0)));
}

/** What is still owed for this invoice's own charges; 0 unless it is open. */
export function ownBalance(inv: Pick<BalanceInvoice, "status" | "totalAmount" | "amountPaid" | "carryForward">): number {
    if (!isOpen(inv)) return 0;
    return Math.max(0, ownCharges(inv) - Math.max(0, Number(inv.amountPaid || 0)));
}

const ymOf = (inv: Pick<BalanceInvoice, "billingYm" | "billingPeriod">) =>
    inv.billingYm || toBillingYm(stripBillingPeriodSuffix(inv.billingPeriod || ""));

/**
 * The same tenant's invoices as `inv`: the unit's current tenant when `inv` is
 * theirs, otherwise the same unit and (non-empty) email.
 */
export function sameTenantInvoices<T extends BalanceInvoice>(
    inv: BalanceInvoice,
    all: T[],
    unit?: { id: string; tenantEmail?: string; tenantHistory?: { moveOutDate?: string }[] },
): T[] {
    if (unit && unit.id === inv.unitId && currentTenantInvoices([inv], unit).length === 1) return currentTenantInvoices(all, unit);
    const email = (inv.tenantEmail || "").toLowerCase();
    return all.filter(i => i.unitId === inv.unitId && Boolean(email) && (i.tenantEmail || "").toLowerCase() === email);
}

/**
 * Earlier open invoices whose debt `inv` shows as carry-forward, oldest first,
 * and how much of the payment may go to them (`cap`: the carry-forward still
 * owed — never more than the invoice says, never more than they still owe).
 */
export function carriedFor<T extends BalanceInvoice>(
    inv: BalanceInvoice,
    all: T[],
    unit?: { id: string; tenantEmail?: string; tenantHistory?: { moveOutDate?: string }[] },
): { sources: T[]; cap: number } {
    const cf = Math.max(0, Number(inv.carryForward || 0));
    if (cf <= 0 || !isOpen(inv)) return { sources: [], cap: 0 };
    const ym = ymOf(inv);
    const sources = sameTenantInvoices(inv, all, unit)
        .filter(i => i.id !== inv.id && isOpen(i) && !i.masterInvoiceId && ownBalance(i) > 0)
        .filter(i => { const y = ymOf(i); return Boolean(y && ym) && y < ym; })
        .sort((a, b) => (ymOf(a) || "").localeCompare(ymOf(b) || "") || (a.createdAt || "").localeCompare(b.createdAt || ""));
    const owed = sources.reduce((s, i) => s + ownBalance(i), 0);
    return { sources, cap: Math.min(cf, owed) };
}

/** What paying this invoice "in full" takes: the carried months still owed plus its own balance. */
export function amountToClear(
    inv: BalanceInvoice,
    all: BalanceInvoice[],
    unit?: { id: string; tenantEmail?: string; tenantHistory?: { moveOutDate?: string }[] },
): number {
    return ownBalance(inv) + carriedFor(inv, all, unit).cap;
}

/** The invoice as seen by the payment allocation: its own charges only. */
export function asOwnInvoice<T extends BalanceInvoice>(inv: T): T {
    return { ...inv, totalAmount: ownCharges(inv) };
}

// -----------------------------------------------------------------
// Repairing old data (scripts/settleCarriedInvoices.ts)
// -----------------------------------------------------------------

export interface RepairInvoice extends BalanceInvoice {
    unitNumber?: string;
    paidAt?: string;
}

/** Money a later bill received for an earlier month it carried, to move onto that month. */
export interface CarryMove {
    fromId: string;
    toId: string;
    amount: number;
}

export interface CarryRepairPlan {
    moves: CarryMove[];
    /** Final `amountPaid` / status per touched invoice. */
    patches: Map<string, { amountPaid: number; status?: "paid"; paidAt?: string; paidVia?: string }>;
}

/**
 * Before option A, money paid on a bill that showed earlier months stayed on
 * that bill and the earlier invoices stayed open, so they still showed as due.
 * This re-applies that money the way payments work now: the carried months
 * first (oldest first, up to the bill's carry-forward), then the bill's own
 * charges. Earlier invoices paid off this way get `paidVia`. Only the same
 * unit and tenant (email, compared without case) are matched.
 */
export function carryRepairPlan(invoices: RepairInvoice[], now: string): CarryRepairPlan {
    const live = invoices.filter(i => i.status !== "written-off");
    const paid = new Map(live.map(i => [i.id, Math.max(0, Number(i.amountPaid || 0))]));
    const key = (i: RepairInvoice) => `${i.unitId || ""}|${(i.tenantEmail || "").toLowerCase()}`;
    const ym = (i: RepairInvoice) => ymOf(i) || "";
    const moves: CarryMove[] = [];
    const patches: CarryRepairPlan["patches"] = new Map();
    const owed = (i: RepairInvoice) => Math.max(0, ownCharges(i) - (paid.get(i.id) || 0));

    const carriers = live
        .filter(i => Number(i.carryForward || 0) > 0 && i.unitId)
        .sort((a, b) => ym(a).localeCompare(ym(b)));
    for (const x of carriers) {
        // A bill marked paid keeps its own charges; only money above them was for the
        // carried months. A bill still open is re-applied carried-months-first,
        // the way payments work now.
        const xPaidNow = paid.get(x.id) || 0;
        const movable = Math.min(x.status === "paid" ? xPaidNow - ownCharges(x) : xPaidNow, Number(x.carryForward || 0));
        if (movable <= 0.5) continue;
        let left = Math.round(movable);
        const sources = live
            .filter(s => s.id !== x.id && key(s) === key(x) && (s.status === "unpaid" || s.status === "pending") && !s.masterInvoiceId)
            .filter(s => ym(s) && ym(s) < ym(x) && owed(s) > 0)
            .sort((a, b) => ym(a).localeCompare(ym(b)) || (a.createdAt || "").localeCompare(b.createdAt || ""));
        for (const s of sources) {
            if (left <= 0) break;
            const amount = Math.min(left, owed(s));
            if (amount <= 0) continue;
            moves.push({ fromId: x.id, toId: s.id, amount });
            paid.set(s.id, (paid.get(s.id) || 0) + amount);
            paid.set(x.id, (paid.get(x.id) || 0) - amount);
            left -= amount;
            const sPaid = paid.get(s.id)!;
            patches.set(s.id, {
                amountPaid: sPaid,
                ...(sPaid >= ownCharges(s) - 0.5 ? { status: "paid" as const, paidAt: x.paidAt || now, paidVia: x.id } : {}),
            });
            const xPaid = paid.get(x.id)!;
            patches.set(x.id, {
                amountPaid: xPaid,
                ...(xPaid >= ownCharges(x) - 0.5 && x.status !== "paid" ? { status: "paid" as const, paidAt: x.paidAt || now } : {}),
            });
        }
    }
    return { moves, patches };
}
