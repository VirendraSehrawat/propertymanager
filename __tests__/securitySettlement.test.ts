import { describe, it, expect } from "vitest";
import { buildSecuritySettlement, securityMonthSummary } from "@/lib/securitySettlement";

const base = {
    unit: { id: "u1", unitNumber: "SA 101", buildingId: "b1", tenantEmail: "t@x.com", tenantName: "Tina" },
    invoice: { id: "inv1", totalAmount: 6000, amountPaid: 0, billingPeriod: "Final bill (Move-out)" },
    deposit: 8000, deduction: 500, adjust: 0, refund: 0, refundFrom: "cash" as const,
    settledBy: "staff@x.com", now: "2026-12-08T10:00:00.000Z",
};

describe("buildSecuritySettlement", () => {
    it("adjusts the deposit against the invoice without a cash inflow, and refunds the rest", () => {
        const s = buildSecuritySettlement({ ...base, adjust: 6000, refund: 1500 });
        expect(s.errors).toEqual([]);
        expect(s.available).toBe(7500);
        expect(s.invoicePatch).toMatchObject({ amountPaid: 6000, status: "paid", paidAt: base.now });
        expect(s.ledgerRow).toMatchObject({ type: "security-adjustment", amountPaid: 6000, invoiceId: "inv1", balance: 0 });
        expect(s.refundRow).toMatchObject({ direction: "outflow", category: "Security Refund", amount: 1500 });
        expect(s.record).toMatchObject({ adjusted: 6000, refunded: 1500, retained: 0 });
    });

    it("keeps the invoice partly open when the adjustment is smaller than the bill", () => {
        const s = buildSecuritySettlement({ ...base, adjust: 2000 });
        expect(s.invoicePatch).toMatchObject({ amountPaid: 2000, status: "pending" });
        expect(s.ledgerRow).toMatchObject({ balance: -4000 });
        expect(s.refundRow).toBeUndefined();
        expect(s.retained).toBe(5500);
    });

    it("rejects more than the deposit or more than the invoice owes", () => {
        expect(buildSecuritySettlement({ ...base, adjust: 5000, refund: 3000 }).errors).toHaveLength(1);
        expect(buildSecuritySettlement({ ...base, invoice: { ...base.invoice, amountPaid: 5000 }, adjust: 2000 }).errors).toHaveLength(1);
    });

    it("records a pure refund as an upi outflow when paid by upi", () => {
        const s = buildSecuritySettlement({ ...base, refund: 7500, refundFrom: "upi" });
        expect(s.ledgerRow).toBeUndefined();
        expect(s.refundRow).toMatchObject({ paidFrom: "upi", amount: 7500 });
    });
});

describe("securityMonthSummary", () => {
    const daily = [
        { date: "2026-12-03", direction: "inflow", category: "security-deposit", amount: 5000, unitId: "u1", unitNumber: "SA 204", buildingId: "b1" },
        { date: "2026-12-10", direction: "outflow", category: "Security Refund", amount: 3000, unitId: "u2", unitNumber: "SA 101", buildingId: "b1" },
        { date: "2026-11-30", direction: "inflow", category: "security-deposit", amount: 9999, unitId: "u3", unitNumber: "SA 1", buildingId: "b1" },
        { date: "2026-12-04", direction: "inflow", category: "rent", amount: 700, unitId: "u1", unitNumber: "SA 204", buildingId: "b1" },
        { date: "2026-12-05", direction: "inflow", category: "security-deposit", amount: 100, unitId: "u9", unitNumber: "X", buildingId: "b2" },
    ];
    const ledger = [{ type: "security-adjustment", amountPaid: 2000, createdAt: "2026-12-10T05:00:00.000Z", unitId: "u2", unitNumber: "SA 101" }];

    it("totals deposits and what was returned (refunded + adjusted) for the month and building", () => {
        const s = securityMonthSummary({ daily, ledger, ym: "2026-12", buildingId: "b1", unitBuilding: () => "b1" });
        expect(s).toMatchObject({ collected: 5000, refunded: 3000, adjusted: 2000, returned: 5000 });
        expect(s.movements).toHaveLength(3);
    });
});
