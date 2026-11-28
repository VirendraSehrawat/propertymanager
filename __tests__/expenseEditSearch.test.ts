/** §4.9 edit an expense and §4.13 find expenses — pure helpers. */
import { describe, it, expect } from "vitest";
import { buildExpenseEdit, expenseEditError } from "@/lib/expenseWrite";
import { expenseCategoriesIn, searchExpenses } from "@/lib/expenses";

const now = "2026-11-28T10:00:00.000Z";
const exp = {
    amount: 1200, category: "Plumbing", description: "Tap washer", date: "2026-11-27",
    buildingId: "b1", buildingName: "Block A", receiptUrl: "https://r/1.jpg", dailyLedgerId: "L1",
};
const input = { amount: 1200, category: "Plumbing", description: "Tap washer", date: "2026-11-27", buildingId: "b1", buildingName: "Block A" };

describe("expenseEditError", () => {
    it("allows a normal edit", () => {
        expect(expenseEditError(exp, input, [])).toBeNull();
    });
    it("refuses settled and deleted expenses", () => {
        expect(expenseEditError({ ...exp, settled: true }, input, [])).toMatch(/admin/);
        expect(expenseEditError({ ...exp, deleted: true }, input, [])).toMatch(/deleted/);
    });
    it("refuses a closed original date and a closed new date", () => {
        expect(expenseEditError(exp, input, [{ date: "2026-11-27", status: "closed" }])).toMatch(/closed/);
        expect(expenseEditError(exp, { ...input, date: "2026-11-25" }, [{ date: "2026-11-25", status: "closed" }])).toMatch(/2026-11-25 is closed/);
    });
    it("validates amount and description", () => {
        expect(expenseEditError(exp, { ...input, amount: 0 }, [])).toMatch(/Amount/);
        expect(expenseEditError(exp, { ...input, amount: NaN }, [])).toMatch(/Amount/);
        expect(expenseEditError(exp, { ...input, description: "  " }, [])).toMatch(/Description/);
    });
});

describe("buildExpenseEdit", () => {
    it("returns null when nothing changed", () => {
        expect(buildExpenseEdit(exp, input, "e@x.com", now)).toBeNull();
        expect(buildExpenseEdit(exp, { ...input, description: " Tap washer " }, "e@x.com", now)).toBeNull();
    });

    it("patches the expense and its Daily mirror, keeping the old values in history", () => {
        const r = buildExpenseEdit(exp, { ...input, amount: 1500, category: "Electrical" }, "e@x.com", now)!;
        expect(r.changed).toEqual(["amount", "category"]);
        expect(r.expensePatch).toMatchObject({
            amount: 1500, category: "Electrical", editedBy: "e@x.com", editedAt: now, receiptUrl: "https://r/1.jpg",
            editHistory: [{ at: now, by: "e@x.com", previous: { amount: 1200, category: "Plumbing" } }],
        });
        // Mirror keeps the lower-case category convention of buildExpenseWrite.
        expect(r.ledgerPatch).toMatchObject({ amount: 1500, category: "electrical", date: "2026-11-27", editedBy: "e@x.com" });
    });

    it("appends to an existing history", () => {
        const earlier = { at: "2026-11-01", by: "x", previous: { amount: 1000 } };
        const r = buildExpenseEdit({ ...exp, editHistory: [earlier] }, { ...input, description: "Tap + washer" }, "e@x.com", now)!;
        expect(r.expensePatch.editHistory).toEqual([earlier, { at: now, by: "e@x.com", previous: { description: "Tap washer" } }]);
    });

    it("replaces the receipt only when a new one is given", () => {
        const r = buildExpenseEdit(exp, { ...input, receiptUrl: "https://r/2.jpg" }, "e@x.com", now)!;
        expect(r.changed).toEqual(["receiptUrl"]);
        expect(r.expensePatch.receiptUrl).toBe("https://r/2.jpg");
        expect(r.ledgerPatch?.receiptUrl).toBe("https://r/2.jpg");
    });

    it("moves to another building / General", () => {
        const r = buildExpenseEdit(exp, { ...input, buildingId: "", buildingName: "" }, "e@x.com", now)!;
        expect(r.expensePatch).toMatchObject({ buildingId: "", buildingName: "General" });
        expect(r.changed).toEqual(["buildingId", "buildingName"]);
    });

    it("has no mirror patch for old expenses without a Daily row", () => {
        const r = buildExpenseEdit({ ...exp, dailyLedgerId: undefined }, { ...input, amount: 1 }, "e@x.com", now)!;
        expect(r.ledgerPatch).toBeNull();
    });
});

describe("searchExpenses", () => {
    const list = [
        { id: "1", amount: 1200, description: "Tank cleaning", category: "Cleaning", buildingId: "b1", buildingName: "Block A", createdBy: "ravi@x.com", date: "2026-08-14" },
        { id: "2", amount: 450, description: "Tap washer", category: "Plumbing", buildingId: "b2", buildingName: "Block B", createdBy: "sita@x.com", date: "2026-11-02" },
        { id: "3", amount: 800, description: "Daily helper", category: "labour", buildingId: "", buildingName: "General", date: "2026-11-03" },
    ];
    const ids = (q: Parameters<typeof searchExpenses>[1]) => searchExpenses(list, q).map(e => e.id);

    it("returns everything with no filters", () => {
        expect(ids({})).toEqual(["1", "2", "3"]);
    });
    it("matches every word across description, category, building, person and date", () => {
        expect(ids({ query: "tank" })).toEqual(["1"]);
        expect(ids({ query: "block plumbing" })).toEqual(["2"]);
        expect(ids({ query: "ravi" })).toEqual(["1"]);
        expect(ids({ query: "2026-08" })).toEqual(["1"]);
        expect(ids({ query: "tank sita" })).toEqual([]);
    });
    it("matches amounts written with ₹ and commas", () => {
        expect(ids({ query: "₹1,200" })).toEqual(["1"]);
        expect(ids({ query: "450" })).toEqual(["2"]);
    });
    it("filters by building, including General", () => {
        expect(ids({ buildingId: "b2" })).toEqual(["2"]);
        expect(ids({ buildingId: "general" })).toEqual(["3"]);
    });
    it("filters by category ignoring case (old lower-case Daily rows)", () => {
        expect(ids({ category: "Labour" })).toEqual(["3"]);
    });
    it("lists each category once for the filter", () => {
        expect(expenseCategoriesIn([...list, { category: "Labour" }, { category: "" }])).toEqual(["Cleaning", "labour", "Plumbing"]);
    });
});
