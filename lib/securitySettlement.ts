/**
 * Settling a leaving tenant's security deposit against the final bill (§3.8).
 *
 * The deposit held (less any checklist deduction) can be:
 *   • adjusted against the final invoice — recorded as a `security-adjustment`
 *     ledger row that raises the invoice's `amountPaid` (so the ledger/invoice
 *     invariant holds). It is deliberately NOT a Daily Ledger inflow and not in
 *     COLLECTION_ROW_TYPES: the cash was already counted when the deposit was
 *     collected;
 *   • refunded — recorded as a Daily Ledger outflow;
 *   • or partly kept (the remainder, shown as `retained`).
 */

import { localDateKey } from "@/lib/payments";

export const SECURITY_ADJUSTMENT_TYPE = "security-adjustment";
export const SECURITY_ADJUSTED_TXN = "SECURITY_ADJUSTED";

export type RefundSource = "cash" | "upi" | "owner";

export interface SecuritySettlementInput {
    unit: { id: string; unitNumber: string; buildingId?: string; tenantEmail?: string; tenantName?: string };
    /** The invoice as it will be after the final amounts are saved. */
    invoice: { id: string; totalAmount: number; amountPaid?: number; billingPeriod?: string };
    deposit: number;
    deduction: number;
    adjust: number;
    refund: number;
    refundFrom: RefundSource;
    settledBy: string;
    now: string;
}

export interface SecuritySettlement {
    errors: string[];
    available: number;
    retained: number;
    /** Invoice fields to merge when something is adjusted. */
    invoicePatch?: { amountPaid: number; status: "paid" | "pending"; transactionId: string; paidAt?: string };
    ledgerRow?: Record<string, unknown>;
    refundRow?: Record<string, unknown>;
    /** Summary stored on the invoice as `securitySettlement`. */
    record: { deposit: number; deduction: number; adjusted: number; refunded: number; retained: number; settledAt: string };
}

export function securityAvailable(deposit: number, deduction: number): number {
    return Math.max(0, (Number(deposit) || 0) - (Number(deduction) || 0));
}

export function buildSecuritySettlement(input: SecuritySettlementInput): SecuritySettlement {
    const { unit, invoice, now, settledBy } = input;
    const available = securityAvailable(input.deposit, input.deduction);
    const adjust = Number(input.adjust) || 0;
    const refund = Number(input.refund) || 0;
    const total = Math.max(0, Number(invoice.totalAmount) || 0);
    const paid = Math.max(0, Number(invoice.amountPaid) || 0);
    const outstanding = Math.max(0, total - paid);

    const errors: string[] = [];
    if (adjust < 0 || refund < 0) errors.push("Amounts can't be negative.");
    if (adjust + refund > available + 0.5) errors.push(`Adjust + refund can't be more than the ₹${available.toLocaleString("en-IN")} available.`);
    if (adjust > outstanding + 0.5) errors.push(`The invoice only has ₹${outstanding.toLocaleString("en-IN")} left to pay.`);

    const base = {
        tenantEmail: unit.tenantEmail || "",
        unitId: unit.id,
        unitNumber: unit.unitNumber,
    };
    const record = {
        deposit: Number(input.deposit) || 0,
        deduction: Number(input.deduction) || 0,
        adjusted: adjust,
        refunded: refund,
        retained: Math.max(0, available - adjust - refund),
        settledAt: now,
    };
    const result: SecuritySettlement = { errors, available, retained: record.retained, record };
    if (errors.length > 0) return result;

    if (adjust > 0) {
        const newPaid = paid + adjust;
        const fullyPaid = newPaid >= total - 0.5;
        result.invoicePatch = {
            amountPaid: newPaid,
            status: fullyPaid ? "paid" : "pending",
            transactionId: SECURITY_ADJUSTED_TXN,
            ...(fullyPaid ? { paidAt: now } : {}),
        };
        result.ledgerRow = {
            ...base,
            invoiceId: invoice.id,
            billingPeriod: invoice.billingPeriod || "Final bill (Move-out)",
            invoiceAmount: total,
            amountPaid: adjust,
            balance: fullyPaid ? 0 : -(total - newPaid),
            type: SECURITY_ADJUSTMENT_TYPE,
            transactionId: SECURITY_ADJUSTED_TXN,
            settledBy,
            createdAt: now,
            paymentMode: "security",
            paymentNote: "Adjusted from security deposit",
        };
    }
    if (refund > 0) {
        result.refundRow = {
            date: localDateKey(new Date(now)),
            direction: "outflow",
            category: "Security Refund",
            amount: refund,
            description: `${unit.unitNumber} · Security deposit refund`,
            unitId: unit.id,
            unitNumber: unit.unitNumber,
            ...(unit.buildingId ? { buildingId: unit.buildingId } : {}),
            tenantName: unit.tenantName || "",
            tenantEmail: unit.tenantEmail || "",
            ...(input.refundFrom !== "cash" ? { paidFrom: input.refundFrom } : {}),
            note: "Refund of security deposit on move-out",
            recordedBy: settledBy,
            createdBy: settledBy,
            createdAt: now,
        };
    }
    return result;
}

export interface SecurityMovement {
    date: string;
    unitId?: string;
    unitNumber: string;
    tenantName?: string;
    amount: number;
    kind: "collected" | "refunded" | "adjusted";
}

export interface SecurityMonthSummary {
    collected: number;
    refunded: number;
    adjusted: number;
    /** Total handed back by checkout: refunded + adjusted into the final bill. */
    returned: number;
    movements: SecurityMovement[];
}

/**
 * Security-deposit movements in a month ("YYYY-MM"): deposits collected and
 * refunded come from Daily Ledger rows; deposits adjusted against a final bill
 * from `security-adjustment` ledger rows.
 */
export function securityMonthSummary(input: {
    daily: { date?: string; direction?: string; category?: string; amount?: number; unitId?: string; unitNumber?: string; tenantName?: string; buildingId?: string; deleted?: boolean }[];
    ledger: { type?: string; amountPaid?: number; createdAt?: string; unitId?: string; unitNumber?: string; deleted?: boolean }[];
    ym: string;
    buildingId?: string;
    /** Building of a unit, for ledger rows that don't carry one. */
    unitBuilding?: (unitId: string) => string | undefined;
    tenantOf?: (unitId: string) => string | undefined;
}): SecurityMonthSummary {
    const { ym, buildingId } = input;
    const movements: SecurityMovement[] = [];
    for (const r of input.daily) {
        if (r.deleted || !(r.date || "").startsWith(ym)) continue;
        if (buildingId && r.buildingId && r.buildingId !== buildingId) continue;
        if (buildingId && !r.buildingId && r.unitId && input.unitBuilding?.(r.unitId) !== buildingId) continue;
        const amount = Number(r.amount) || 0;
        if (r.direction === "inflow" && r.category === "security-deposit") {
            movements.push({ date: r.date!, unitId: r.unitId, unitNumber: r.unitNumber || "", tenantName: r.tenantName, amount, kind: "collected" });
        } else if (r.direction === "outflow" && r.category === "Security Refund") {
            movements.push({ date: r.date!, unitId: r.unitId, unitNumber: r.unitNumber || "", tenantName: r.tenantName, amount, kind: "refunded" });
        }
    }
    for (const r of input.ledger) {
        if (r.deleted || r.type !== SECURITY_ADJUSTMENT_TYPE) continue;
        const date = r.createdAt ? localDateKey(new Date(r.createdAt)) : "";
        if (!date.startsWith(ym)) continue;
        if (buildingId && (!r.unitId || input.unitBuilding?.(r.unitId) !== buildingId)) continue;
        movements.push({ date, unitId: r.unitId, unitNumber: r.unitNumber || "", tenantName: r.unitId ? input.tenantOf?.(r.unitId) : undefined, amount: Number(r.amountPaid) || 0, kind: "adjusted" });
    }
    movements.sort((a, b) => a.date.localeCompare(b.date));
    const sum = (k: SecurityMovement["kind"]) => movements.filter(m => m.kind === k).reduce((s, m) => s + m.amount, 0);
    const refunded = sum("refunded");
    const adjusted = sum("adjusted");
    return { collected: sum("collected"), refunded, adjusted, returned: refunded + adjusted, movements };
}
