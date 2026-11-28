/**
 * Totals for Collections → ✏️ Edit invoice. Framework-free so the rules can be
 * unit-tested:
 *   • carry-forward is recomputed from the SAME tenant's open invoices of
 *     EARLIER months only (never a later month, another unit or a previous
 *     tenant); custom / final bills keep what they had;
 *   • task / service lines (`customItems`) stay in the total;
 *   • money already paid is kept: the status is recomputed against the new
 *     total, and a total below what was paid is refused (the excess would vanish);
 *   • the unit's meter reading moves only when this is the unit's latest invoice.
 */

import {
    carryForwardFromInvoices,
    composeInvoiceTotal,
    currentTenantInvoices,
    customItemsTotal,
    stripBillingPeriodSuffix,
    type CarryForwardInvoice,
} from "@/lib/allocation";
import { toBillingYm } from "@/lib/billingPeriods";

export interface EditableInvoice extends CarryForwardInvoice {
    unitId?: string;
    tenantEmail?: string;
    billingYm?: string;
    createdAt?: string;
    carryForward?: number;
    isCustom?: boolean;
    paidAt?: string;
}

export type InvoiceEditResult =
    | { kind: "blocked"; reason: string }
    | {
          kind: "ok";
          carryForward: number;
          totalAmount: number;
          /** Unchanged for written-off invoices. */
          status?: "unpaid" | "pending" | "paid";
          paidAt?: string;
          clearPaidAt: boolean;
          /** Move `unit.lastMeterReading` to this invoice's reading. */
          updateUnitReading: boolean;
      };

const ymOf = (inv: { billingYm?: string; billingPeriod?: string }) =>
    inv.billingYm || toBillingYm(stripBillingPeriodSuffix(inv.billingPeriod || ""));

export function buildInvoiceEdit(args: {
    invoice: EditableInvoice;
    allInvoices: EditableInvoice[];
    /** The unit, when it still exists — scopes carry-forward to its current tenant. */
    unit?: { id: string; tenantEmail?: string; tenantHistory?: { moveOutDate?: string }[] };
    baseRent: number;
    electricityCharge: number;
    /** The (possibly edited) billing period label. */
    billingPeriod: string;
    readingChanged: boolean;
    now: string;
}): InvoiceEditResult {
    const { invoice, allInvoices, unit, baseRent, electricityCharge, billingPeriod, now } = args;
    const editYm = toBillingYm(stripBillingPeriodSuffix(billingPeriod)) || ymOf(invoice);

    // The invoice's tenant: the unit's current tenant when it is theirs, else match by unit + email.
    const isCurrentTenants = unit && currentTenantInvoices([invoice], unit).length === 1;
    const email = (invoice.tenantEmail || "").toLowerCase();
    const sameTenant = isCurrentTenants
        ? currentTenantInvoices(allInvoices, unit!)
        : allInvoices.filter(i => i.unitId === invoice.unitId && Boolean(email) && (i.tenantEmail || "").toLowerCase() === email);
    const earlier = sameTenant.filter(i => {
        const ym = ymOf(i);
        return Boolean(ym && editYm) && ym < editYm;
    });
    const carryForward = invoice.isCustom
        ? Number(invoice.carryForward || 0)
        : carryForwardFromInvoices(earlier, { excludeInvoiceId: invoice.id });

    const totalAmount = composeInvoiceTotal({ baseRent, electricityCharge, carryForward }).total + customItemsTotal(invoice);
    const paid = Number(invoice.amountPaid || 0);
    if (paid > totalAmount + 0.5) {
        return {
            kind: "blocked",
            reason: `₹${paid.toLocaleString("en-IN")} is already paid, more than the new total of ₹${totalAmount.toLocaleString("en-IN")}. Correct the payment first, or keep the total at least that high.`,
        };
    }

    const writtenOff = invoice.status === "written-off";
    const status = writtenOff ? undefined : paid <= 0 ? "unpaid" : paid >= totalAmount - 0.5 ? "paid" : "pending";
    const laterInvoice = allInvoices.some(i => i.id !== invoice.id && i.unitId === invoice.unitId && !i.isCustom && (ymOf(i) || "") > (editYm || ""));

    return {
        kind: "ok",
        carryForward,
        totalAmount,
        ...(status ? { status } : {}),
        ...(status === "paid" && !invoice.paidAt ? { paidAt: now } : {}),
        clearPaidAt: Boolean(status && status !== "paid" && invoice.paidAt),
        updateUnitReading: args.readingChanged && Boolean(invoice.unitId) && !laterInvoice,
    };
}
