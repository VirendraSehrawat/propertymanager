import { describe, it, expect } from "vitest";
import { buildParkingCollection, buildSecurityCollection } from "@/lib/securityParking";

const unit = { id: "u1", unitNumber: "SA 101", buildingId: "b1", tenantEmail: "t@x.com", tenantName: "Tina" };
const base = { mode: "cash" as const, collectedBy: "staff@x.com", now: "2026-12-07T10:00:00.000Z" };

describe("buildSecurityCollection", () => {
    it("records the deposit on the unit and as a security-deposit inflow", () => {
        const plan = buildSecurityCollection(unit, { ...base, amount: "8000" });
        expect(plan.errors).toEqual([]);
        expect(plan.unitPatch).toEqual({ securityDeposit: 8000, securityDepositDate: base.now, securityCollectedAt: base.now });
        expect(plan.ledgerRow).toMatchObject({ direction: "inflow", category: "security-deposit", amount: 8000, unitId: "u1", paymentMode: "cash", transactionId: "CASH_COLLECTED" });
    });

    it("blocks a second collection and bad amounts", () => {
        expect(buildSecurityCollection({ ...unit, securityCollectedAt: "2026-12-01" }, { ...base, amount: 8000 }).errors).toHaveLength(1);
        expect(buildSecurityCollection(unit, { ...base, amount: 0 }).errors).toHaveLength(1);
    });
});

describe("buildParkingCollection", () => {
    it("records a parking inflow for the month and remembers the charge", () => {
        const plan = buildParkingCollection(unit, { ...base, amount: 1000, month: "2026-12", mode: "upi", reference: "123" });
        expect(plan.errors).toEqual([]);
        expect(plan.unitPatch).toEqual({ parkingCharge: 1000 });
        expect(plan.parkingMonth).toBe("2026-12");
        expect(plan.ledgerRow).toMatchObject({ category: "parking", billingYm: "2026-12", amount: 1000, transactionId: "UPI:123" });
    });

    it("rejects a month already collected, a missing month and a bad amount", () => {
        expect(buildParkingCollection({ ...unit, parkingPaidMonths: ["2026-12"] }, { ...base, amount: 1000, month: "2026-12" }).errors).toHaveLength(1);
        expect(buildParkingCollection(unit, { ...base, amount: 1000, month: "" }).errors).toHaveLength(1);
        expect(buildParkingCollection(unit, { ...base, amount: -5, month: "2026-12" }).errors).toHaveLength(1);
    });
});
