/**
 * Pure helpers for the final (move-out) invoice. After a tenant is vacated the
 * employee can set any rent and electricity amount, either on the unit's open
 * invoice or on a fresh final invoice.
 */

import { localDateKey } from "@/lib/payments";
import { meterOverrideDecision } from "@/lib/meterInvoice";
import { inclusiveDays, proratedRent } from "@/lib/customInvoice";
import { toBillingYm } from "@/lib/billingPeriods";
import { stripBillingPeriodSuffix } from "@/lib/allocation";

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

// -----------------------------------------------------------------
// Pro-rated final bill (§3.8)
// -----------------------------------------------------------------

/** What was recorded about the move-out, stored on the invoice as `finalBill`. */
export interface FinalBillRecord {
    moveOutDate: string;
    rentFrom?: string;
    rentTo?: string;
    rentDays: number;
    previousReading?: number;
    finalReading?: number;
    units?: number;
    electricityRate?: number;
}

export interface FinalBillInvoice {
    id: string;
    billingYm?: string;
    billingPeriod?: string;
    status?: string;
    baseRent?: number;
    electricityCharge?: number;
    masterInvoiceId?: string;
}

export interface FinalBillInput {
    baseRent: number;
    paymentDay?: number;
    /** ISO timestamp or YYYY-MM-DD. */
    moveInDate?: string;
    lastMeterReading?: number;
    /** ₹ per unit: the unit's own rate, else the default. */
    electricityRate: number;
    /** YYYY-MM-DD the tenant left; that day isn't charged (as with a transfer). */
    moveOutDate: string;
    finalReading?: number | null;
    /** The leaving tenant's invoices on this unit (any status). */
    invoices: FinalBillInvoice[];
}

export interface FinalBillPlan {
    /** Rent cycle the move-out falls in: payment day to the next payment day (exclusive). */
    cycleStart: string;
    cycleEnd: string;
    rentFrom: string;
    rentTo: string;
    rentDays: number;
    /** Rent for rentFrom..rentTo (whole cycle = the full rent). */
    rentDue: number;
    units: number;
    electricity: number;
    electricityRate: number;
    previousReading: number;
    readingError?: string;
    /** The invoice that already bills this cycle, if any. */
    cycleInvoice?: { id: string; open: boolean; corporate: boolean; billingPeriod?: string };
    /** Where the final amounts should go: an open invoice id, or "new". */
    target: string;
    /** Rent already paid for days after the move-out (cycle billed and paid). */
    unusedRent: number;
    unusedDays: number;
    note: string;
}

const pad2 = (n: number) => String(n).padStart(2, "0");
const ymd = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const dim = (y: number, m: number) => new Date(y, m + 1, 0).getDate();
const payDate = (y: number, m: number, day: number) => new Date(y, m, Math.min(day, dim(y, m)));
const localDay = (s?: string): Date | null => {
    if (!s) return null;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(s);
    return Number.isNaN(d.getTime()) ? null : new Date(d.getFullYear(), d.getMonth(), d.getDate());
};
const fmt = (s: string) => localDay(s)?.toLocaleDateString("en-IN", { day: "numeric", month: "short" }) ?? s;
const invoiceYm = (inv: FinalBillInvoice) => inv.billingYm || toBillingYm(stripBillingPeriodSuffix(inv.billingPeriod || ""));
const isOpen = (inv: FinalBillInvoice) => inv.status === "unpaid" || inv.status === "pending";

/**
 * Work out the final bill for a tenant leaving on `moveOutDate`. Rent is
 * billed in advance per cycle (payment day → next payment day, see
 * `computeRentPeriod`), so:
 *   • cycle not billed yet → new invoice: rent from the cycle start (or
 *     move-in) to the day before move-out, plus final electricity;
 *   • cycle billed, still open → that invoice: its full rent is replaced by
 *     the pro-rated rent and the final electricity is added;
 *   • cycle billed and paid → new invoice with the final electricity only; the
 *     rent paid for days after the move-out is shown as `unusedRent`.
 * Electricity is (final reading − last reading) × rate.
 */
export function finalBillPlan(input: FinalBillInput): FinalBillPlan {
    const out = localDay(input.moveOutDate) ?? new Date();
    const day = Math.min(Math.max(1, Number(input.paymentDay) || 1), 31);
    let start = payDate(out.getFullYear(), out.getMonth(), day);
    if (start > out) start = payDate(out.getFullYear(), out.getMonth() - 1, day);
    const end = payDate(start.getFullYear(), start.getMonth() + 1, day);
    const moveIn = localDay(input.moveInDate);
    const from = moveIn && moveIn > start ? moveIn : start;
    const to = new Date(out.getFullYear(), out.getMonth(), out.getDate() - 1);
    const rentFrom = ymd(from);
    const rentTo = ymd(to);
    const cycleDays = inclusiveDays(ymd(start), ymd(new Date(end.getFullYear(), end.getMonth(), end.getDate() - 1)));
    const rentDays = to < from ? 0 : inclusiveDays(rentFrom, rentTo);
    const baseRent = Number(input.baseRent) || 0;
    const rentDue = rentDays === 0 ? 0 : rentDays >= cycleDays && from.getTime() === start.getTime() ? baseRent : proratedRent(baseRent, rentFrom, rentTo);

    // Electricity since the last reading.
    const previousReading = Number(input.lastMeterReading) || 0;
    const rate = Number(input.electricityRate) || 0;
    const final = input.finalReading;
    let units = 0;
    let readingError: string | undefined;
    if (final !== null && final !== undefined && Number.isFinite(final)) {
        if (final < previousReading) readingError = `The final reading is below the last reading (${previousReading}).`;
        else units = final - previousReading;
    }
    const electricity = Math.round(units * rate);

    // Is this cycle already billed? A meter invoice for the cycle's month, or
    // the move-in invoice when the tenant moved in during this cycle.
    const cycleYm = ymd(start).slice(0, 7);
    const real = input.invoices.filter(i => i.status !== "written-off" && !/move-out|final bill/i.test(i.billingPeriod || ""));
    const billing = real.find(i => invoiceYm(i) === cycleYm)
        ?? (moveIn && moveIn >= start ? real.find(i => /move-in/i.test(i.billingPeriod || "")) : undefined);
    const cycleInvoice = billing
        ? { id: billing.id, open: isOpen(billing), corporate: Boolean(billing.masterInvoiceId), billingPeriod: billing.billingPeriod }
        : undefined;

    const range = rentDays > 0 ? `${fmt(rentFrom)} – ${fmt(rentTo)} (${rentDays} day${rentDays === 1 ? "" : "s"})` : "no days";
    let target = "new";
    let unusedRent = 0;
    let unusedDays = 0;
    let note: string;
    if (!cycleInvoice) {
        note = `Rent ${range} isn't billed yet — it goes on a new final invoice.`;
    } else if (cycleInvoice.open && !cycleInvoice.corporate) {
        target = cycleInvoice.id;
        note = `${cycleInvoice.billingPeriod || "This cycle's invoice"} still charges the full rent — it is reduced to ${range}.`;
    } else {
        // Days from the move-out day to the end of the paid cycle.
        const lastPaid = ymd(new Date(end.getFullYear(), end.getMonth(), end.getDate() - 1));
        unusedDays = inclusiveDays(input.moveOutDate, lastPaid);
        unusedRent = unusedDays > 0 ? proratedRent(baseRent, input.moveOutDate, lastPaid) : 0;
        note = cycleInvoice.corporate
            ? `This cycle is billed on a corporate invoice — only the final electricity goes on the new invoice.`
            : `Rent for this cycle is already paid in full; ₹${unusedRent.toLocaleString("en-IN")} covers ${unusedDays} day${unusedDays === 1 ? "" : "s"} after the move-out — refund it with the deposit if agreed.`;
    }

    return {
        cycleStart: ymd(start), cycleEnd: ymd(end), rentFrom, rentTo, rentDays, rentDue,
        units, electricity, electricityRate: rate, previousReading, readingError,
        cycleInvoice, target, unusedRent, unusedDays, note,
    };
}

/**
 * Suggested amounts for the chosen invoice: the cycle's open invoice gets the
 * pro-rated rent plus final electricity; another open invoice keeps its rent
 * and gets the final electricity added; a new invoice gets whatever rent isn't
 * billed yet plus the final electricity.
 */
export function finalBillSuggestion(plan: FinalBillPlan, targetId: string, invoices: FinalBillInvoice[]): VacateAmounts {
    const inv = invoices.find(i => i.id === targetId);
    if (inv) {
        const rent = inv.id === plan.cycleInvoice?.id ? plan.rentDue : Number(inv.baseRent) || 0;
        return { rent, electricity: (Number(inv.electricityCharge) || 0) + plan.electricity };
    }
    return { rent: plan.cycleInvoice ? 0 : plan.rentDue, electricity: plan.electricity };
}

/** What to store as `finalBill` on the invoice. */
export function finalBillRecord(plan: FinalBillPlan, moveOutDate: string, finalReading?: number | null): FinalBillRecord {
    const hasReading = finalReading !== null && finalReading !== undefined && Number.isFinite(finalReading) && !plan.readingError;
    return {
        moveOutDate,
        rentDays: plan.rentDays,
        ...(plan.rentDays > 0 ? { rentFrom: plan.rentFrom, rentTo: plan.rentTo } : {}),
        ...(hasReading ? { previousReading: plan.previousReading, finalReading: Number(finalReading), units: plan.units, electricityRate: plan.electricityRate } : {}),
    };
}

export function buildVacateInvoice(args: {
    unitId: string;
    unitNumber: string;
    tenantEmail: string;
    amounts: VacateAmounts;
    note?: string;
    now?: string;
    /** Move-out details (§3.8): readings and rent dates go on the invoice. */
    finalBill?: FinalBillRecord;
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
            previousReading: args.finalBill?.previousReading ?? 0,
            currentReading: args.finalBill?.finalReading ?? 0,
            electricityConsumed: args.finalBill?.units ?? 0,
            ...(args.finalBill?.electricityRate ? { electricityRate: args.finalBill.electricityRate } : {}),
            electricityCharge: args.amounts.electricity,
            totalAmount: args.amounts.rent + args.amounts.electricity,
            billingPeriod: "Final bill (Move-out)",
            billingYm: ym,
            status: "unpaid",
            transactionId: "",
            isCustom: true,
            manualUnitsReason: args.note?.trim() || "Move-out final bill",
            ...(args.finalBill ? { finalBill: args.finalBill, moveOutDate: args.finalBill.moveOutDate } : {}),
            ...(args.finalBill?.rentFrom ? { rentPeriod: `${fmt(args.finalBill.rentFrom)} – ${fmt(args.finalBill.rentTo!)}` } : {}),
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
            securityCollectedAt: "",
            parkingCharge: "",
            parkingPaidMonths: [],
            lastChecklistDeduction: "",
            // The lease belonged to the tenant who left; a stale leaseEnd would
            // show the next tenant as "lease ended" on Home → Today.
            leaseStart: "",
            leaseEnd: "",
            // Notice is done with; the unit needs cleaning / checks before the next tenant (§3.8).
            plannedMoveOut: "",
            noticeRecordedAt: "",
            noticeRecordedBy: "",
            readyForLet: false,
            coTenants: [],
        },
    };
}
