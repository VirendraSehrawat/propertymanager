/** §4.1: one category list, old spellings mapped to their label. */
import { describe, it, expect } from "vitest";
import { EXPENSE_CATEGORIES, categoryEmoji, categoryFields, categoryFix, normalizeExpenseCategory } from "@/lib/expenses";

describe("normalizeExpenseCategory", () => {
    it("keeps labels as they are", () => {
        for (const c of EXPENSE_CATEGORIES) expect(normalizeExpenseCategory(c.value)).toBe(c.value);
    });
    it("maps the old Daily ➖ Outflow values", () => {
        expect(normalizeExpenseCategory("labour")).toBe("Labour");
        expect(normalizeExpenseCategory("material")).toBe("Material");
        expect(normalizeExpenseCategory("utilities")).toBe("Utilities (Building)");
        expect(normalizeExpenseCategory("repair")).toBe("Maintenance");
        expect(normalizeExpenseCategory("other")).toBe("Other");
    });
    it("maps lower-cased copies written to the Daily ledger", () => {
        expect(normalizeExpenseCategory("common area")).toBe("Common Area");
        expect(normalizeExpenseCategory("staff salary")).toBe("Staff Salary");
        expect(normalizeExpenseCategory("utilities (building)")).toBe("Utilities (Building)");
        expect(normalizeExpenseCategory(" PLUMBING ")).toBe("Plumbing");
    });
    it("keeps unknown categories and turns empty into Other", () => {
        expect(normalizeExpenseCategory("Gardening")).toBe("Gardening");
        expect(normalizeExpenseCategory("")).toBe("Other");
        expect(normalizeExpenseCategory(undefined)).toBe("Other");
    });
    it("finds the emoji for old spellings too", () => {
        expect(categoryEmoji("labour")).toBe(categoryEmoji("Labour"));
        expect(categoryEmoji("common area")).toBe("🏛️");
    });
});

describe("categoryFields", () => {
    it("shows worker/hours for Labour, qty + vendor for Material, vendor otherwise", () => {
        expect(categoryFields("labour")).toEqual({ worker: true, quantity: false, vendor: false });
        expect(categoryFields("Material")).toEqual({ worker: false, quantity: true, vendor: true });
        expect(categoryFields("Plumbing")).toEqual({ worker: false, quantity: false, vendor: true });
    });
});

describe("categoryFix (migration plan)", () => {
    it("fixes expenses and Daily outflows", () => {
        expect(categoryFix({ category: "labour" }, "expenses")).toEqual({ from: "labour", to: "Labour" });
        expect(categoryFix({ category: "common area", direction: "outflow" }, "dailyLedger")).toEqual({ from: "common area", to: "Common Area" });
    });
    it("leaves labels, inflows and deleted rows alone", () => {
        expect(categoryFix({ category: "Plumbing" }, "expenses")).toBeNull();
        expect(categoryFix({ category: "rent", direction: "inflow" }, "dailyLedger")).toBeNull();
        expect(categoryFix({ category: "labour", deleted: true }, "expenses")).toBeNull();
    });
    it("gives a missing category the Other label", () => {
        expect(categoryFix({}, "expenses")).toEqual({ from: "", to: "Other" });
    });
});
