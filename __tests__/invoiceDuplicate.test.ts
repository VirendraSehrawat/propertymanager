import { describe, it, expect } from "vitest";
import { invoiceMonthKey, findMonthInvoice, guardMonthInvoice } from "@/lib/invoiceDuplicate";

const inv = (id: string, extra: Record<string, unknown> = {}) => ({ id, ...extra });

describe("invoiceMonthKey", () => {
    it("parses regular, rent-only and electricity-only ids", () => {
        expect(invoiceMonthKey("inv_abc_09_2026")).toEqual({ unitId: "abc", month: "2026-09" });
        expect(invoiceMonthKey("inv_abc_09_2026_rent")).toEqual({ unitId: "abc", month: "2026-09" });
        expect(invoiceMonthKey("inv_a_b_09_2026_elec")).toEqual({ unitId: "a_b", month: "2026-09" });
    });
    it("ignores move-in, vacate and custom invoices", () => {
        expect(invoiceMonthKey("inv_abc_movein_2026-09-03")).toBeNull();
        expect(invoiceMonthKey("inv_abc_vacate_20260903101010")).toBeNull();
        expect(invoiceMonthKey("inv_abc_custom_20260903101010")).toBeNull();
        expect(invoiceMonthKey("randomAutoId")).toBeNull();
    });
});

describe("findMonthInvoice", () => {
    it("finds an invoice under a different id suffix", () => {
        const list = [inv("inv_u1_09_2026_rent")];
        expect(findMonthInvoice(list, "u1", "2026-09")?.id).toBe("inv_u1_09_2026_rent");
    });
    it("ignores other units, other months and soft-deleted invoices", () => {
        const list = [inv("inv_u2_09_2026"), inv("inv_u1_08_2026"), inv("inv_u1_09_2026", { deleted: true })];
        expect(findMonthInvoice(list, "u1", "2026-09")).toBeUndefined();
    });
});

describe("guardMonthInvoice", () => {
    it("creates when nothing exists for the unit and month", () => {
        expect(guardMonthInvoice([], "u1", "2026-09", "inv_u1_09_2026")).toEqual({ kind: "create", id: "inv_u1_09_2026" });
    });
    it("reuses the same id (idempotent overwrite)", () => {
        const r = guardMonthInvoice([inv("inv_u1_09_2026")], "u1", "2026-09", "inv_u1_09_2026");
        expect(r).toEqual({ kind: "reuse", id: "inv_u1_09_2026" });
    });
    it("rejects a second invoice for the month under a different id", () => {
        const r = guardMonthInvoice([inv("inv_u1_09_2026")], "u1", "2026-09", "inv_u1_09_2026_rent");
        expect(r.kind).toBe("duplicate");
        if (r.kind === "duplicate") expect(r.existingId).toBe("inv_u1_09_2026");
    });
    it("rejects a second create when the first is a different unit-month id form", () => {
        const r = guardMonthInvoice([inv("inv_u1_09_2026_elec")], "u1", "2026-09", "inv_u1_09_2026");
        expect(r.kind).toBe("duplicate");
    });
});
