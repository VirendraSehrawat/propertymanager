import { describe, it, expect } from "vitest";
import { summarizeSecurityDeposits } from "@/lib/securityDeposits";

describe("summarizeSecurityDeposits", () => {
    const entries = [
        { id: "1", date: "2026-12-13", direction: "inflow", category: "security-deposit", amount: 5000, unitNumber: "SA 403", paymentMode: "cash" },
        { id: "2", date: "2026-12-14", direction: "inflow", category: "security-deposit", amount: 5000, unitNumber: "SA 310", paymentMode: "upi" },
        { id: "3", date: "2026-12-14", direction: "inflow", category: "security-deposit", amount: 7000, unitNumber: "SA 111" },
        { id: "4", date: "2026-12-14", direction: "inflow", category: "security-deposit", amount: 9999, deleted: true },
        { id: "5", date: "2026-12-14", direction: "inflow", category: "rent", amount: 8000 },
        { id: "6", date: "2026-12-15", direction: "outflow", category: "Security Refund", amount: 3000 },
        { id: "7", date: "2026-12-15", direction: "outflow", category: "Security Refund", amount: 100, deleted: true },
    ];

    it("totals deposits and refunds, ignoring deleted and other categories", () => {
        const s = summarizeSecurityDeposits(entries);
        expect(s.collected).toBe(17000);
        expect(s.refunded).toBe(3000);
        expect(s.net).toBe(14000);
        expect(s.deposits.map(d => d.id)).toEqual(["3", "2", "1"]);
    });

    it("splits deposits by payment mode", () => {
        expect(summarizeSecurityDeposits(entries).byMode).toEqual({ cash: 5000, digital: 5000, unspecified: 7000 });
    });

    it("handles no entries", () => {
        expect(summarizeSecurityDeposits([])).toMatchObject({ collected: 0, refunded: 0, net: 0, deposits: [] });
    });
});
