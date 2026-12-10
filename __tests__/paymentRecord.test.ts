import { describe, it, expect } from "vitest";
import {
    buildLedgerEditPlan, buildPaymentRecordPlan, findDuplicates, formatRoomHistory, pickTargetInvoice, validatePaymentRequest,
    type LedgerRow, type PaymentRequest,
} from "@/lib/paymentRecord";
import { assertPlanInvariant } from "@/lib/paymentPlan";
import type { Invoice, Unit } from "@/types";

const unit = { id: "u1", unitNumber: "204", baseRent: 8000, tenantEmail: "t@x.com", tenantName: "Asha", status: "occupied" } as Unit;
const inv = (o: Partial<Invoice>): Invoice => ({
    id: "i1", unitId: "u1", unitNumber: "204", tenantEmail: "t@x.com", status: "unpaid", totalAmount: 8000, amountPaid: 0,
    billingPeriod: "August 2026", billingYm: "2026-08", baseRent: 8000, createdAt: "2026-08-08T00:00:00Z", ...o,
}) as Invoice;
const req = (o: Partial<PaymentRequest> = {}): PaymentRequest => ({ amount: 8000, mode: "upi", reference: "UTR1", by: "m@x.com", ...o });

describe("validatePaymentRequest", () => {
    it("requires a reference for non-cash and a positive amount", () => {
        expect(validatePaymentRequest({ amount: 0, mode: "upi", by: "a" }).errors.join()).toMatch(/amount/);
        expect(validatePaymentRequest({ amount: 5, mode: "upi", by: "a" }).errors.join()).toMatch(/reference/);
        expect(validatePaymentRequest({ amount: 5, mode: "cash", by: "a" }).request?.mode).toBe("cash");
        expect(validatePaymentRequest({ amount: 5, mode: "cash" }).errors.join()).toMatch(/by/);
    });
});

describe("pickTargetInvoice", () => {
    const invoices = [inv({ id: "aug" }), inv({ id: "sep", billingPeriod: "September 2026", billingYm: "2026-09", createdAt: "2026-09-08T00:00:00Z" }), inv({ id: "jul", status: "paid", billingYm: "2026-07", billingPeriod: "July 2026", amountPaid: 8000 })];
    it("defaults to the oldest open invoice", () => {
        const r = pickTargetInvoice({}, unit, invoices);
        expect("invoice" in r && r.invoice.id).toBe("aug");
    });
    it("honours the month and refuses an already paid one", () => {
        const sep = pickTargetInvoice({ month: "2026-09" }, unit, invoices);
        expect("invoice" in sep && sep.invoice.id).toBe("sep");
        expect(pickTargetInvoice({ month: "2026-07" }, unit, invoices)).toHaveProperty("error");
    });
});

describe("findDuplicates", () => {
    const today = "2026-09-08";
    const rows: LedgerRow[] = [{ id: "l1", unitId: "u1", amountPaid: 8000, paymentReference: "UTR1", createdAt: "2026-09-08T10:00:00+05:30" }];
    it("flags same reference or same amount on same day", () => {
        expect(findDuplicates(req(), unit, rows, today)).toHaveLength(1);
        expect(findDuplicates(req({ reference: "OTHER" }), unit, rows, today)).toHaveLength(1);
        expect(findDuplicates(req({ reference: "OTHER", amount: 5000 }), unit, rows, today)).toHaveLength(0);
    });
    it("ignores soft-deleted rows", () => {
        expect(findDuplicates(req(), unit, [{ ...rows[0], deleted: true }], today)).toHaveLength(0);
    });
});

describe("buildPaymentRecordPlan", () => {
    it("partial payment keeps the invoice open and keeps the ledger invariant", () => {
        const aug = inv({ id: "aug" });
        const plan = buildPaymentRecordPlan(req({ amount: 3000 }), unit, aug, [aug]);
        assertPlanInvariant(plan);
        expect(plan.invoicePatches[0].patch).toMatchObject({ amountPaid: 3000, status: "pending" });
        expect(plan.ledgerRows[0]).toMatchObject({ type: "partial-payment", amountPaid: 3000, paymentReference: "UTR1" });
        expect(plan.dailyLedgerRow?.data.amount).toBe(3000);
    });
    it("overpayment clears the invoice then the next open one", () => {
        const aug = inv({ id: "aug" });
        const sep = inv({ id: "sep", billingYm: "2026-09", billingPeriod: "September 2026", createdAt: "2026-09-08T00:00:00Z" });
        const plan = buildPaymentRecordPlan(req({ amount: 10000 }), unit, aug, [aug, sep]);
        expect(plan.invoicePatches.map((p) => p.invoiceId)).toEqual(["aug", "sep"]);
        expect(plan.invoicePatches[0].patch.status).toBe("paid");
    });
    it("uses the stated payment date", () => {
        const aug = inv({ id: "aug" });
        const plan = buildPaymentRecordPlan(req({ date: "2026-09-05" }), unit, aug, [aug]);
        expect(plan.dailyLedgerRow?.data.date).toBe("2026-09-05");
    });
});

describe("buildLedgerEditPlan", () => {
    const row: LedgerRow = { id: "pay_x_l0", invoiceId: "i1", amountPaid: 8000, invoiceAmount: 8000, balance: 0, paymentMode: "upi", paymentReference: "UTR1", type: "payment" };
    const base = { req: { ledgerId: "pay_x_l0", reason: "typo", by: "m@x.com" }, row, allRows: [row], invoice: inv({ amountPaid: 8000, status: "paid" }), groupRowCount: 1 };

    it("lowering the amount re-derives the invoice and mirrors the daily ledger", () => {
        const p = buildLedgerEditPlan({ ...base, req: { ...base.req, amount: 5000 }, dailyRow: { id: "pay_x_d", amount: 8000 } });
        expect(p.ledgerPatch).toMatchObject({ amountPaid: 5000, balance: -3000, originalAmountPaid: 8000, correctionNote: "typo" });
        expect(p.invoicePatch?.patch).toMatchObject({ amountPaid: 5000, status: "pending", paidAt: null });
        expect(p.dailyPatch?.patch.amount).toBe(5000);
    });
    it("warns instead of touching a consolidated daily row", () => {
        const p = buildLedgerEditPlan({ ...base, req: { ...base.req, amount: 5000 }, dailyRow: { id: "pay_x_d", amount: 8000 }, groupRowCount: 2 });
        expect(p.dailyPatch).toBeUndefined();
        expect(p.warnings.join()).toMatch(/Daily Ledger/);
    });
    it("reference-only edit leaves amounts alone", () => {
        const p = buildLedgerEditPlan({ ...base, req: { ...base.req, reference: "UTR2" } });
        expect(p.ledgerPatch).toMatchObject({ paymentReference: "UTR2", transactionId: "UPI:UTR2" });
        expect(p.invoicePatch).toBeUndefined();
    });
    it("reports a no-op", () => {
        expect(buildLedgerEditPlan({ ...base, req: { ...base.req, amount: 8000 } }).warnings.join()).toMatch(/Nothing to change/);
    });
});

describe("formatRoomHistory", () => {
    it("lists invoices with their payments", () => {
        const md = formatRoomHistory(unit, [inv({ amountPaid: 3000, status: "pending" })], [{ id: "l1", invoiceId: "i1", amountPaid: 3000, paymentMode: "cash", createdAt: "2026-08-10T00:00:00Z" }]);
        expect(md).toContain("August 2026");
        expect(md).toContain("l1");
        expect(md).toContain("Open balance");
    });
});
