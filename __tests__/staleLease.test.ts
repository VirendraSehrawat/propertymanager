import { describe, it, expect } from "vitest";
import { classifyLease, leaseTime } from "@/lib/staleLease";

const occupied = { status: "occupied", tenantName: "Ravi", moveInDate: "2026-10-05T06:30:00.000Z" };
const prevTenant = { tenantName: "Asha", moveInDate: "2025-11-01", moveOutDate: "2026-09-30T10:00:00.000Z" };

describe("classifyLease", () => {
    it("ignores units without lease dates", () => {
        expect(classifyLease({ status: "vacant" })).toEqual({ action: "keep" });
        expect(classifyLease({ ...occupied, leaseStart: "", leaseEnd: "" })).toEqual({ action: "keep" });
    });

    it("clears lease dates left on a vacant unit", () => {
        expect(classifyLease({ status: "vacant", leaseStart: "2025-11-01", leaseEnd: "2026-10-31" }).action).toBe("clear");
    });

    it("clears a lease that ended before the current tenant moved in", () => {
        const v = classifyLease({ ...occupied, leaseEnd: "2026-09-30" });
        expect(v.action).toBe("clear");
    });

    it("clears a lease that started while the previous tenant lived here", () => {
        const v = classifyLease({ ...occupied, leaseStart: "2025-11-01", leaseEnd: "2026-12-31", tenantHistory: [prevTenant] });
        expect(v).toMatchObject({ action: "clear" });
        expect(v.action === "clear" && v.reason).toContain("Asha");
    });

    it("keeps the current tenant's own lease", () => {
        expect(classifyLease({ ...occupied, leaseStart: "2026-10-05", leaseEnd: "2027-10-04", tenantHistory: [prevTenant] }))
            .toEqual({ action: "keep" });
    });

    it("keeps a lease signed a day before move-in (timezone slack)", () => {
        expect(classifyLease({ ...occupied, leaseStart: "2026-10-04", leaseEnd: "2027-10-03" })).toEqual({ action: "keep" });
    });

    it("keeps a promoted co-tenant's lease (move-in date unchanged by the transfer)", () => {
        const unit = {
            status: "occupied", moveInDate: "2025-11-01T00:00:00.000Z", leaseStart: "2025-11-01", leaseEnd: "2026-12-31",
            tenantHistory: [{ tenantName: "Primary", moveInDate: "2025-11-01", moveOutDate: "2026-10-01T00:00:00.000Z" }],
        };
        expect(classifyLease(unit)).toEqual({ action: "keep" });
    });

    it("sends ambiguous cases to review instead of clearing", () => {
        expect(classifyLease({ status: "occupied", leaseEnd: "2026-12-31" }).action).toBe("review");
        expect(classifyLease({ ...occupied, leaseStart: "2026-01-01", leaseEnd: "2026-12-31" }).action).toBe("review");
    });

    it("ignores history entries from before the lease started", () => {
        const old = { tenantName: "Old", moveOutDate: "2024-12-31T00:00:00.000Z" };
        expect(classifyLease({ ...occupied, leaseStart: "2026-01-01", leaseEnd: "2026-12-31", tenantHistory: [old] }).action).toBe("review");
    });
});

describe("leaseTime", () => {
    it("reads plain dates as local midnight and rejects junk", () => {
        expect(leaseTime("2026-10-05")).toBe(new Date(2026, 9, 5).getTime());
        expect(leaseTime("not a date")).toBeNull();
        expect(leaseTime("")).toBeNull();
    });
});
