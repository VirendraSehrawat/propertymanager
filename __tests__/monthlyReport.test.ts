import { describe, it, expect } from "vitest";
import { buildMonthlyReport, formatMonthlyReport, isValidYm } from "../lib/monthlyReport";

const daily = [
    { id: "1", date: "2026-09-03", direction: "inflow", category: "Rent", amount: 10000, buildingId: "b1", paymentMode: "cash" },
    { id: "2", date: "2026-09-05", direction: "inflow", category: "Rent", amount: 5000, unitId: "u2", paymentMode: "upi" },
    { id: "3", date: "2026-09-06", direction: "inflow", category: "security-deposit", amount: 20000, buildingId: "b1", paymentMode: "cash" },
    { id: "4", date: "2026-09-07", direction: "inflow", category: "Rent", amount: 999, buildingId: "b1", paymentMode: "cash", deleted: true },
    { id: "5", date: "2026-08-31", direction: "inflow", category: "Rent", amount: 777, buildingId: "b1", paymentMode: "cash" },
    { id: "6", date: "2026-09-10", direction: "outflow", category: "labour", amount: 1500, buildingId: "b1", expenseId: "e1" },
    { id: "7", date: "2026-09-11", direction: "outflow", category: "Security Refund", amount: 8000, buildingId: "b1" },
];
const expenses = [
    { id: "e1", amount: 1500, category: "labour", date: "2026-09-10", buildingId: "b1", settled: true },
    { id: "e2", amount: 300, category: "Cleaning", date: "2026-09-12", buildingId: "b2" },
    { id: "e3", amount: 50, category: "Cleaning", date: "2026-09-12", buildingId: "b1", deleted: true },
];
const units = [{ id: "u1", buildingId: "b1" }, { id: "u2", buildingId: "b2" }];
const invoices = [
    { id: "i1", unitId: "u1", status: "paid", totalAmount: 12000, amountPaid: 12000, billingYm: "2026-09" },
    { id: "i2", unitId: "u2", status: "unpaid", totalAmount: 9000, carryForward: 2000, amountPaid: 1000, billingPeriod: "September 2026" },
    { id: "i3", unitId: "u1", status: "paid", totalAmount: 500, amountPaid: 500, billingYm: "2026-08" },
];
const base = { ym: "2026-09", buildingNames: { b1: "Alpha", b2: "Beta" }, daily, expenses, invoices, units };

describe("buildMonthlyReport", () => {
    it("totals collections for the month, excluding deleted rows, other months and deposits", () => {
        const r = buildMonthlyReport(base);
        expect(r.collections.total).toBe(15000);
        expect(r.collections.count).toBe(2);
        expect(r.security).toEqual({ collected: 20000, refunded: 8000 });
    });

    it("attributes rows without a building through their unit and normalises categories", () => {
        const r = buildMonthlyReport(base);
        expect(r.collections.byBuilding.map(b => [b.key, b.total])).toEqual([["Alpha", 10000], ["Beta", 5000]]);
        expect(r.expenses.byCategory.map(c => c.key)).toEqual(["Labour", "Cleaning"]);
        expect(r.expenses.total).toBe(1800);
        expect(r.expenses.settled).toBe(1500);
        expect(r.expenses.unsettled).toBe(300);
    });

    it("computes net and billing from own charges only", () => {
        const r = buildMonthlyReport(base);
        expect(r.net).toBe(15000 - 1800 - 0);
        expect(r.billing).toEqual({ invoices: 2, billed: 12000 + 7000, outstanding: 6000 });
    });

    it("scopes everything to one building", () => {
        const r = buildMonthlyReport({ ...base, buildingId: "b2" });
        expect(r.collections.total).toBe(5000);
        expect(r.expenses.total).toBe(300);
        expect(r.billing.invoices).toBe(1);
    });

    it("warns when expenses and their daily-ledger mirrors disagree, or a mode is missing", () => {
        const r = buildMonthlyReport(base);
        expect(r.warnings.join(" ")).toMatch(/mirrors total/);
        const r2 = buildMonthlyReport({ ...base, daily: [{ id: "x", date: "2026-09-01", direction: "inflow", category: "Rent", amount: 1, buildingId: "b1" }], expenses: [] });
        expect(r2.warnings.join(" ")).toMatch(/no payment mode/);
    });

    it("counts unlinked outflows against net", () => {
        const r = buildMonthlyReport({ ...base, daily: [...daily, { id: "8", date: "2026-09-20", direction: "outflow", category: "Other", amount: 200, buildingId: "b1" }] });
        expect(r.otherOutflows).toBe(200);
        expect(r.net).toBe(15000 - 1800 - 200);
    });

    it("renders markdown with the month and key figures", () => {
        const md = formatMonthlyReport(buildMonthlyReport(base));
        expect(md).toContain("# Monthly report: September 2026 (all buildings)");
        expect(md).toContain("₹15,000");
        expect(md).toContain("| Labour |");
    });

    it("validates the month format", () => {
        expect(isValidYm("2026-09")).toBe(true);
        expect(isValidYm("2026-13")).toBe(false);
        expect(isValidYm("Sep 2026")).toBe(false);
    });
});
