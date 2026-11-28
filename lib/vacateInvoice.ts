/**
 * Pure helpers for the final (move-out) invoice. After a tenant is vacated the
 * employee can set any rent and electricity amount, either on the unit's open
 * invoice or on a fresh final invoice.
 */

import { localDateKey } from "@/lib/payments";
import { meterOverrideDecision } from "@/lib/meterInvoice";

export interface VacateAmounts {
    rent: number;
    electricity: number;
}

export function vacateAmountErrors(a: VacateAmounts): string[] {
    const errs: string[] = [];
    if (!Number.isFinite(a.rent) || a.rent < 0) errs.push("Rent must be 0 or more.");
    if (!Number.isFinite(a.electricity) || a.electricity < 0) errs.push("Electricity bill must be 0 or more.");
    return errs;
}

/** Fields to merge into an existing invoice when its rent / electricity is overridden. */
export function applyVacateAmounts(
    inv: { carryForward?: number; customItems?: { amount: number }[] },
    a: VacateAmounts,
): { baseRent: number; electricityCharge: number; totalAmount: number } {
    const extras = (inv.customItems || []).reduce((s, t) => s + (Number(t.amount) || 0), 0);
    return {
        baseRent: a.rent,
        electricityCharge: a.electricity,
        totalAmount: a.rent + a.electricity + (Number(inv.carryForward) || 0) + extras,
    };
}

/**
 * Open invoices of the tenant who just left that the final bill may update.
 * Other tenants' invoices on the same unit and corporate-grouped invoices
 * (which must be changed through their master) are left out.
 */
export function vacateCandidates<T extends {
    unitId?: string; tenantEmail?: string; status?: string; masterInvoiceId?: string; createdAt?: string;
}>(invoices: T[], vacated: { id: string; tenantEmail?: string }): T[] {
    const email = (vacated.tenantEmail || "").toLowerCase();
    return invoices
        .filter(i => i.unitId === vacated.id)
        .filter(i => i.status === "unpaid" || i.status === "pending")
        .filter(i => !i.masterInvoiceId)
        .filter(i => !email || !i.tenantEmail || i.tenantEmail.toLowerCase() === email)
        .sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || ""));
}

export type VacateUpdate =
    | { kind: "blocked"; reason: string }
    | {
        kind: "update";
        patch: { baseRent: number; electricityCharge: number; totalAmount: number; status: "unpaid" | "pending" | "paid"; paidAt?: string };
        /** True when an existing `paidAt` must be removed (the invoice is no longer fully paid). */
        clearPaidAt: boolean;
    };

/**
 * New amounts for an open invoice, keeping money already received: the status
 * is recomputed against the new total (same rules as a Meter override), and a
 * total below what was already paid is refused instead of losing the payment.
 */
export function vacateUpdate(
    inv: {
        carryForward?: number; customItems?: { amount: number }[];
        status?: string; totalAmount?: number; amountPaid?: number; paidAt?: string; transactionId?: string; masterInvoiceId?: string;
    },
    a: VacateAmounts,
    now: string = new Date().toISOString(),
): VacateUpdate {
    const amounts = applyVacateAmounts(inv, a);
    const decision = meterOverrideDecision(inv, amounts.totalAmount);
    if (decision.kind === "blocked") return decision;
    const status = decision.kind === "override" ? decision.status : "unpaid";
    const patch: Extract<VacateUpdate, { kind: "update" }>["patch"] = { ...amounts, status };
    if (status === "paid" && !inv.paidAt) patch.paidAt = now;
    return { kind: "update", patch, clearPaidAt: status !== "paid" && Boolean(inv.paidAt) };
}

export function buildVacateInvoice(args: {
    unitId: string;
    unitNumber: string;
    tenantEmail: string;
    amounts: VacateAmounts;
    note?: string;
    now?: string;
}): { invoiceId: string; fields: Record<string, unknown> } {
    const now = args.now || new Date().toISOString();
    // Local month (IST for staff), so a bill made just after midnight on the 1st isn't filed under last month.
    const ym = localDateKey(new Date(now)).slice(0, 7);
    return {
        invoiceId: `inv_${args.unitId}_vacate_${now.replace(/\D/g, "").slice(0, 14)}`,
        fields: {
            unitId: args.unitId,
            unitNumber: args.unitNumber,
            tenantEmail: args.tenantEmail,
            baseRent: args.amounts.rent,
            previousReading: 0,
            currentReading: 0,
            electricityConsumed: 0,
            electricityCharge: args.amounts.electricity,
            totalAmount: args.amounts.rent + args.amounts.electricity,
            billingPeriod: "Final bill (Move-out)",
            billingYm: ym,
            status: "unpaid",
            transactionId: "",
            isCustom: true,
            manualUnitsReason: args.note?.trim() || "Move-out final bill",
            createdAt: now,
        },
    };
}

export interface VacatePlan {
    deposit: number;
    deduction: number;
    refund: number;
    historyEntry: {
        tenantName: string;
        tenantEmail: string;
        tenantPhone: string;
        moveInDate: string;
        moveOutDate: string;
        securityDeposit: number;
        securityRefund: number;
        coTenants: unknown[];
    };
    unitUpdate: Record<string, unknown>;
}

/** Security-deposit refund, history entry and unit patch for removing a tenant. */
export function buildVacatePlan(
    unit: {
        tenantName?: string; tenantEmail?: string; tenantPhone?: string; moveInDate?: string;
        securityDeposit?: number | string; lastChecklistDeduction?: number | string; coTenants?: unknown[];
    } | undefined,
    now: string,
): VacatePlan {
    const deposit = unit?.securityDeposit ? Number(unit.securityDeposit) : 0;
    const deduction = unit?.lastChecklistDeduction ? Number(unit.lastChecklistDeduction) : 0;
    const refund = Math.max(0, deposit - deduction);
    return {
        deposit,
        deduction,
        refund,
        historyEntry: {
            tenantName: unit?.tenantName || "",
            tenantEmail: unit?.tenantEmail || "",
            tenantPhone: unit?.tenantPhone || "",
            moveInDate: unit?.moveInDate || "",
            moveOutDate: now,
            securityDeposit: deposit,
            securityRefund: refund,
            coTenants: unit?.coTenants || [],
        },
        unitUpdate: {
            status: "vacant",
            tenantEmail: "",
            tenantName: "",
            tenantPhone: "",
            moveInDate: "",
            paymentDay: "",
            securityDeposit: "",
            securityDepositDate: "",
            lastChecklistDeduction: "",
            // The lease belonged to the tenant who left; a stale leaseEnd would
            // show the next tenant as "lease ended" on Home → Today.
            leaseStart: "",
            leaseEnd: "",
            coTenants: [],
        },
    };
}
