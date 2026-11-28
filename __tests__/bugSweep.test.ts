/**
 * Regression tests for the bugs found in the 28 Nov 2026 review of the
 * employee screens (see docs/EMPLOYEE_WORKFLOW_IMPROVEMENTS.md, "Bug sweep").
 */
import { describe, it, expect } from "vitest";
import { carryForwardFromInvoices, currentTenantInvoices, invoiceOwnDue, openInvoicesToReassign, pendingSplit } from "@/lib/allocation";
import { allocateMasterPayment } from "@/lib/masterAllocation";
import { buildMeterInvoice } from "@/lib/meterInvoice";
import { buildInvoiceEdit } from "@/lib/invoiceEdit";
import { buildTransferPlan, transferStayDays } from "@/lib/transfer";
import { computeRentPeriod } from "@/lib/billingPeriods";
import type { Invoice, Unit } from "@/types";

const inv = (id: string, extra: Partial<Invoice> = {}) => ({
    id, unitId: "u1", tenantEmail: "a@x.com", status: "unpaid", baseRent: 1000, electricityCharge: 0, totalAmount: 1000,
    billingPeriod: "September 2026", billingYm: "2026-09", createdAt: "2026-09-01T00:00:00.000Z", ...extra,
}) as Invoice;

describe("carry-forward stays with the unit's current tenant (#2)", () => {
    const unit = { id: "u1", tenantEmail: "", tenantHistory: [{ moveOutDate: "2026-08-15T00:00:00.000Z" }] };

    it("never pools other email-less tenants or other units", () => {
        const pool = [
            inv("mine", { tenantEmail: "" }),
            inv("other-unit", { unitId: "u2", tenantEmail: "" }),
            inv("prev-tenant", { tenantEmail: "", createdAt: "2026-07-01T00:00:00.000Z" }), // before the last move-out
            inv("emailed-prev", { tenantEmail: "old@x.com" }),
        ];
        expect(currentTenantInvoices(pool, unit).map(i => i.id)).toEqual(["mine"]);
    });

    it("matches by email (any case) when both have one, and keeps legacy rows without unitId only on email", () => {
        const u = { id: "u1", tenantEmail: "A@x.com" };
        const pool = [inv("a"), inv("b", { tenantEmail: "b@x.com" }), inv("legacy", { unitId: undefined }), inv("legacy-blank", { unitId: undefined, tenantEmail: "" })];
        expect(currentTenantInvoices(pool, u).map(i => i.id)).toEqual(["a", "legacy"]);
    });

    it("the meter invoice no longer adds another tenant's dues", () => {
        const r = buildMeterInvoice({
            unit: { id: "u1", unitNumber: "101", tenantEmail: "", baseRent: 1000, lastMeterReading: 0 },
            billingMonth: "2026-10", input: { previousReading: 0, currentReading: 0 }, defaultRate: 10,
            invoices: [inv("x", { unitId: "u9", tenantEmail: "" }), inv("own", { tenantEmail: "" })], now: "2026-10-01T00:00:00.000Z",
        });
        expect(r.carryForward).toBe(1000); // only "own"
        expect(r.carryForwardSources.map(s => s.invoiceId)).toEqual(["own"]);
    });
});

describe("corporate settle never credits more than the cash (#3)", () => {
    const child = (id: string, unitNumber: string) => inv(id, { unitNumber, baseRent: 10000, electricityCharge: 500, carryForward: 2000, totalAmount: 12500, masterInvoiceId: "m" });

    it("sequential: the sum credited equals the payment", () => {
        const r = allocateMasterPayment(12500, { totalAmount: 25000, amountPaid: 0 }, [child("a", "101"), child("b", "102")]);
        const a = r.perChild.find(p => p.invoiceId === "a")!;
        const b = r.perChild.find(p => p.invoiceId === "b")!;
        expect([a.newAmountPaid, b.newAmountPaid]).toEqual([12500, 0]);
        expect(r.perChild.reduce((s, p) => s + p.appliedNow, 0)).toBe(12500);
        expect(a.status).toBe("paid");
    });

    it("pro-rata: appliedNow matches what was credited", () => {
        // Paying in full reaches the carry-forward part of each child.
        const r = allocateMasterPayment(25000, { totalAmount: 25000, amountPaid: 0 }, [child("a", "101"), child("b", "102")], "pro-rata");
        expect(r.perChild.reduce((s, p) => s + p.appliedNow, 0)).toBe(25000);
        r.perChild.forEach(p => expect(p.appliedNow).toBe(p.newAmountPaid));
    });
});

describe("task lines count as the invoice's own charges (#11)", () => {
    const tasks = inv("t", { baseRent: 0, electricityCharge: 0, customItems: [{ description: "Painting", amount: 1500 }], totalAmount: 1500 } as Partial<Invoice>);

    it("a task-only custom invoice shows what is pending", () => {
        expect(pendingSplit(tasks)).toMatchObject({ pendingOther: 1500, pendingTotal: 1500 });
        expect(pendingSplit({ ...tasks, amountPaid: 500 })).toMatchObject({ pendingOther: 1000, pendingTotal: 1000 });
    });

    it("unpaid task lines carry forward", () => {
        expect(invoiceOwnDue(tasks)).toBe(1500);
        expect(carryForwardFromInvoices([tasks])).toBe(1500);
    });
});

describe("Collections ✏️ Edit (#9)", () => {
    const base = { baseRent: 1000, electricityCharge: 200, readingChanged: false, now: "2026-11-28T10:00:00.000Z" };
    const sep = inv("sep", { status: "unpaid" });
    const oct = inv("oct", { billingPeriod: "October 2026", billingYm: "2026-10", createdAt: "2026-10-01T00:00:00.000Z" });

    it("carries forward only EARLIER months of the same tenant", () => {
        const r = buildInvoiceEdit({ ...base, invoice: sep, allInvoices: [sep, oct, inv("other", { unitId: "u2", billingYm: "2026-08", billingPeriod: "August 2026" })], unit: { id: "u1", tenantEmail: "a@x.com" }, billingPeriod: "September 2026" });
        expect(r).toMatchObject({ kind: "ok", carryForward: 0, totalAmount: 1200 });
        const r2 = buildInvoiceEdit({ ...base, invoice: oct, allInvoices: [sep, oct], unit: { id: "u1", tenantEmail: "a@x.com" }, billingPeriod: "October 2026" });
        expect(r2).toMatchObject({ carryForward: 1000, totalAmount: 2200 });
    });

    it("keeps task lines and a custom bill's own carry-forward", () => {
        const custom = inv("c", { isCustom: true, carryForward: 0, customItems: [{ description: "Deep clean", amount: 800 }] } as Partial<Invoice>);
        const r = buildInvoiceEdit({ ...base, invoice: custom, allInvoices: [inv("aug", { billingYm: "2026-08", billingPeriod: "August 2026" }), custom], unit: { id: "u1", tenantEmail: "a@x.com" }, billingPeriod: "September 2026" });
        expect(r).toMatchObject({ carryForward: 0, totalAmount: 2000 });
    });

    it("refuses a total below what was paid, and recomputes the status otherwise", () => {
        expect(buildInvoiceEdit({ ...base, invoice: inv("p", { amountPaid: 1500, status: "pending" }), allInvoices: [], billingPeriod: "September 2026" }).kind).toBe("blocked");
        expect(buildInvoiceEdit({ ...base, invoice: inv("p", { amountPaid: 1200, status: "pending" }), allInvoices: [], billingPeriod: "September 2026" })).toMatchObject({ status: "paid", paidAt: base.now });
        expect(buildInvoiceEdit({ ...base, baseRent: 5000, invoice: inv("p", { amountPaid: 1200, status: "paid", paidAt: "x" }), allInvoices: [], billingPeriod: "September 2026" })).toMatchObject({ status: "pending", clearPaidAt: true });
    });

    it("moves the unit's meter reading only from its latest invoice", () => {
        expect(buildInvoiceEdit({ ...base, readingChanged: true, invoice: sep, allInvoices: [sep, oct], billingPeriod: "September 2026" })).toMatchObject({ updateUnitReading: false });
        expect(buildInvoiceEdit({ ...base, readingChanged: true, invoice: oct, allInvoices: [sep, oct], billingPeriod: "October 2026" })).toMatchObject({ updateUnitReading: true });
    });
});

describe("transfers (#6, #7)", () => {
    it("counts whole local days up to the transfer day", () => {
        expect(transferStayDays("2026-11-10")).toBe(9);
        // A move-in timestamp counts from its LOCAL day, whatever the time.
        expect(transferStayDays("2026-11-10", new Date(2026, 10, 5, 15, 45).toISOString())).toBe(5);
        expect(transferStayDays("2026-11-10", "2026-11-05")).toBe(5);
        expect(transferStayDays("2026-11-01")).toBe(1);
    });

    it("the deposit moves with the tenant instead of staying behind too", () => {
        const source = { id: "u1", buildingId: "b", unitNumber: "101", baseRent: 1, status: "occupied", tenantEmail: "a@x.com", securityDeposit: 20000, securityDepositDate: "2026-01-01", coTenants: [] } as Unit;
        const plan = buildTransferPlan({ source, destUnitId: "u2", destUnitNumber: "102", transferDate: "2026-11-10", now: "n", coTenantsStay: false });
        expect(plan.sourceUpdate).toMatchObject({ securityDeposit: "", securityDepositDate: "" });
        expect(plan.destUpdate).toMatchObject({ securityDeposit: 20000 });
        const withCo = buildTransferPlan({ source: { ...source, coTenants: [{ name: "B", email: "b@x.com", phone: "", addedAt: "" }] }, destUnitId: "u2", destUnitNumber: "102", transferDate: "2026-11-10", now: "n", coTenantsStay: true });
        expect(withCo.sourceUpdate).toMatchObject({ tenantEmail: "b@x.com", securityDeposit: "" });
    });
});

describe("email change moves open invoices (#12)", () => {
    it("picks the current tenant's open invoices on this unit only", () => {
        const pool = [inv("open"), inv("paid", { status: "paid" }), inv("wo", { status: "written-off" }), inv("other-unit", { unitId: "u2" }), inv("grouped", { masterInvoiceId: "m" })];
        expect(openInvoicesToReassign(pool, { id: "u1", tenantEmail: "a@x.com" }).map(i => i.id)).toEqual(["open", "grouped"]);
    });
});

describe("rent period label with payment day 31 (#12)", () => {
    it("ends on the tenant's day in the next month", () => {
        expect(computeRentPeriod("2026-02", 31)).toMatch(/28 Feb 2026 – 31 Mar 2026/);
        expect(computeRentPeriod("2026-01", 31)).toMatch(/31 Jan 2026 – 28 Feb 2026/);
        expect(computeRentPeriod("2026-10", 5)).toMatch(/5 Oct 2026 – 5 Nov 2026/);
    });
});
