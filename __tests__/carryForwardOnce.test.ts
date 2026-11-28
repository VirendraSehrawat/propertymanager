/**
 * Option A (28 Nov 2026): carry-forward is counted once. Paying a bill that
 * shows earlier months pays those months first, on their own invoices; the
 * bill is "paid" once its own charges are covered; sums use own balances.
 */
import { describe, it, expect } from "vitest";
import { amountToClear, carriedFor, ownBalance, ownCharges } from "@/lib/balance";
import { buildCollectionPaymentPlan } from "@/lib/paymentPlan";
import { openRemaining } from "@/lib/paymentDue";
import { buildTodayList } from "@/lib/todayList";

const unit = { id: "u1", tenantEmail: "a@x.com" };
const sep = { id: "sep", unitId: "u1", unitNumber: "101", tenantEmail: "a@x.com", status: "unpaid", baseRent: 10000, electricityCharge: 0, totalAmount: 10000, amountPaid: 0, billingPeriod: "September 2026", billingYm: "2026-09", createdAt: "2026-09-01" };
const oct = { id: "oct", unitId: "u1", unitNumber: "101", tenantEmail: "a@x.com", status: "unpaid", baseRent: 10000, electricityCharge: 500, carryForward: 10000, totalAmount: 20500, amountPaid: 0, billingPeriod: "October 2026", billingYm: "2026-10", createdAt: "2026-10-01" };

describe("balances", () => {
    it("own charges leave out the carried months", () => {
        expect(ownCharges(oct)).toBe(10500);
        expect(ownBalance(oct)).toBe(10500);
        expect(ownBalance({ ...oct, status: "paid" })).toBe(0);
        // A credit carry-forward (negative) stays netted into the total.
        expect(ownCharges({ totalAmount: 9000, carryForward: -1000 })).toBe(9000);
    });

    it("finds the carried months and what the bill still needs", () => {
        const c = carriedFor(oct, [sep, oct], unit);
        expect(c.sources.map(s => s.id)).toEqual(["sep"]);
        expect(c.cap).toBe(10000);
        expect(amountToClear(oct, [sep, oct], unit)).toBe(20500);
        // September part-paid directly: the bill now needs less.
        expect(amountToClear(oct, [{ ...sep, amountPaid: 4000 }, oct], unit)).toBe(16500);
        // Never more than the bill says was carried.
        expect(carriedFor({ ...oct, carryForward: 3000 }, [sep, oct], unit).cap).toBe(3000);
    });

    it("lists and reminders count each month once", () => {
        expect([sep, oct].reduce((s, i) => s + openRemaining(i), 0)).toBe(20500); // not 30,500
        const today = buildTodayList({ units: [{ id: "u1", unitNumber: "101", buildingId: "b", status: "occupied", tenantEmail: "a@x.com", paymentDay: 1 }], invoices: [sep, oct], activeTickets: [], buildingNames: { b: "A" }, now: new Date(2026, 10, 28) });
        const rent = today.groups.flatMap(g => g.items).find(i => i.kind === "rent");
        expect(rent).toMatchObject({ remaining: 20500, invoiceCount: 2 });
    });
});

describe("paying a bill that carries earlier months", () => {
    const base = { invoice: oct, carryForward: 10000, carried: { sources: [sep], cap: 10000 }, otherPending: [sep], mode: "cash" as const, settledBy: "e@x.com", now: "2026-11-28T10:00:00.000Z" };

    it("in full: September is paid on its own invoice, then October's own charges", () => {
        const plan = buildCollectionPaymentPlan({ ...base, received: 20500 });
        expect(plan.invoicePatches).toEqual([
            { invoiceId: "sep", patch: expect.objectContaining({ status: "paid", amountPaid: 10000 }) },
            { invoiceId: "oct", patch: expect.objectContaining({ status: "paid", amountPaid: 10500 }) },
        ]);
        expect(plan.ledgerRows.map(r => [r.invoiceId, r.amountPaid, r.type])).toEqual([["sep", 10000, "payment"], ["oct", 10500, "payment"]]);
        expect(plan.dailyLedgerRow?.data).toMatchObject({ amount: 20500, invoiceIds: ["sep", "oct"] });
    });

    it("part payment goes to the oldest month first", () => {
        const plan = buildCollectionPaymentPlan({ ...base, received: 12000 });
        expect(plan.invoicePatches).toEqual([
            { invoiceId: "sep", patch: expect.objectContaining({ status: "paid", amountPaid: 10000 }) },
            { invoiceId: "oct", patch: expect.objectContaining({ amountPaid: 2000, status: "pending" }) },
        ]);
    });

    it("money beyond the bill goes to other open invoices, then becomes an advance", () => {
        const nov = { ...sep, id: "nov", billingPeriod: "November 2026", billingYm: "2026-11", totalAmount: 3000, baseRent: 3000, createdAt: "2026-11-01" };
        const plan = buildCollectionPaymentPlan({ ...base, otherPending: [sep, nov], received: 25000 });
        expect(plan.ledgerRows.map(r => [r.invoiceId, r.amountPaid, r.type])).toEqual([
            ["sep", 10000, "payment"], ["oct", 10500, "payment"], ["nov", 3000, "payment"], ["", 1500, "credit"],
        ]);
    });

    it("a bill with no carried months behaves as before", () => {
        const plan = buildCollectionPaymentPlan({ ...base, carried: { sources: [], cap: 0 }, received: 10500, otherPending: [] });
        expect(plan.invoicePatches).toEqual([{ invoiceId: "oct", patch: expect.objectContaining({ status: "paid", amountPaid: 10500 }) }]);
    });

    it("keeps a tenant's UPI reference override on every row (admin approval)", () => {
        const plan = buildCollectionPaymentPlan({ ...base, received: 20500, mode: "upi", transactionIdOverride: "UPI:abc" });
        expect(plan.ledgerRows.every(r => r.transactionId === "UPI:abc")).toBe(true);
    });
});

import { carryRepairPlan } from "@/lib/balance";

describe("repairing bills paid before the fix", () => {
    const now = "2026-11-28T10:00:00.000Z";
    it("moves the carried money from the later bill onto the month it was for", () => {
        const paidOct = { ...oct, status: "paid", amountPaid: 20500, paidAt: "2026-10-12" };
        const { moves, patches } = carryRepairPlan([sep, paidOct], now);
        expect(moves).toEqual([{ fromId: "oct", toId: "sep", amount: 10000 }]);
        expect(patches.get("sep")).toEqual({ amountPaid: 10000, status: "paid", paidAt: "2026-10-12", paidVia: "oct" });
        expect(patches.get("oct")).toEqual({ amountPaid: 10500 });
    });

    it("spreads over several carried months oldest first, and handles a chain of bills", () => {
        const aug = { ...sep, id: "aug", billingPeriod: "August 2026", billingYm: "2026-08", createdAt: "2026-08-01" };
        // Sep carried Aug and was paid in full; Oct carried Sep… but Sep is now paid, nothing left for Oct to move.
        const sepPaid = { ...sep, carryForward: 10000, totalAmount: 20000, status: "paid", amountPaid: 20000 };
        const octPaid = { ...oct, status: "paid", amountPaid: 20500 };
        const { moves } = carryRepairPlan([aug, sepPaid, octPaid], now);
        expect(moves).toEqual([{ fromId: "sep", toId: "aug", amount: 10000 }]);
    });

    it("leaves other tenants, other units, written-off and correct bills alone", () => {
        const paidOct = { ...oct, status: "paid", amountPaid: 20500 };
        expect(carryRepairPlan([{ ...sep, tenantEmail: "b@x.com" }, paidOct], now).moves).toEqual([]);
        expect(carryRepairPlan([{ ...sep, unitId: "u2" }, paidOct], now).moves).toEqual([]);
        expect(carryRepairPlan([{ ...sep, status: "written-off" }, paidOct], now).moves).toEqual([]);
        expect(carryRepairPlan([sep, { ...oct, status: "paid", amountPaid: 10500 }], now).moves).toEqual([]);
    });

    it("part-paid bills: the carried month is paid first, as payments work now", () => {
        const { moves, patches } = carryRepairPlan([sep, { ...oct, status: "pending", amountPaid: 14000 }], now);
        expect(moves).toEqual([{ fromId: "oct", toId: "sep", amount: 10000 }]);
        expect(patches.get("sep")).toEqual({ amountPaid: 10000, status: "paid", paidAt: now, paidVia: "oct" });
        expect(patches.get("oct")).toEqual({ amountPaid: 4000 }); // still owes 6,500 of its own
        // A small payment only reaches the carried month.
        expect(carryRepairPlan([sep, { ...oct, status: "pending", amountPaid: 3000 }], now).moves).toEqual([{ fromId: "oct", toId: "sep", amount: 3000 }]);
    });
});
