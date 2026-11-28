/**
 * Pure helpers for expense allocation & settlement calculations.
 * Kept free of Firebase imports so they can be unit tested in isolation.
 */

/**
 * Canonical list of expense categories shown in the "Log Expense" picker
 * on both the Employee and Admin tabs. Keep this as the single source of
 * truth — adding a category here surfaces it everywhere.
 *
 * The emoji is purely cosmetic (used by the picker + list chips).
 */
export const EXPENSE_CATEGORIES = [
    { value: "Maintenance", emoji: "🛠️" },
    { value: "Labour", emoji: "🧑‍🔧" },
    { value: "Material", emoji: "🧱" },
    { value: "Plumbing", emoji: "🚿" },
    { value: "Electrical", emoji: "⚡" },
    { value: "Painting", emoji: "🎨" },
    { value: "Cleaning", emoji: "🧹" },
    { value: "Supplies", emoji: "📦" },
    { value: "Security", emoji: "🛡️" },
    { value: "Water", emoji: "💧" },
    { value: "Common Area", emoji: "🏛️" },
    { value: "Food & Drinks", emoji: "🍽️" },
    { value: "Travel & Fuel", emoji: "⛽" },
    { value: "Staff Salary", emoji: "👷" },
    { value: "Property Tax", emoji: "🏛️" },
    { value: "Utilities (Building)", emoji: "🔌" },
    { value: "Internet / Cable", emoji: "📶" },
    { value: "Appliances", emoji: "🔧" },
    { value: "Furniture", emoji: "🛋️" },
    { value: "Legal / Documentation", emoji: "📄" },
    { value: "Other", emoji: "📝" },
] as const;

export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number]["value"];

/**
 * Old values written before §4.1, when the Daily ➖ Outflow form had its own
 * lower-case list and the Expenses tab lower-cased its category into the
 * Daily ledger ("common area", "staff salary").
 */
export const LEGACY_CATEGORY_MAP: Readonly<Record<string, ExpenseCategory>> = {
    labour: "Labour",
    labor: "Labour",
    material: "Material",
    materials: "Material",
    utilities: "Utilities (Building)",
    repair: "Maintenance",
    repairs: "Maintenance",
    other: "Other",
};

/**
 * The canonical label for a stored category: exact labels are kept, old Daily
 * values and lower-cased copies map to their label, anything unknown is kept
 * as typed (trimmed), and an empty category becomes "Other".
 */
export function normalizeExpenseCategory(raw: string | undefined | null): string {
    const trimmed = String(raw ?? "").trim();
    if (!trimmed) return "Other";
    const lower = trimmed.toLowerCase();
    const label = EXPENSE_CATEGORIES.find(c => c.value.toLowerCase() === lower);
    if (label) return label.value;
    return LEGACY_CATEGORY_MAP[lower] ?? trimmed;
}

/** Lookup helper — returns the emoji for a category (old spellings included), or 📝 as fallback. */
export function categoryEmoji(category: string | undefined): string {
    const label = normalizeExpenseCategory(category);
    const match = EXPENSE_CATEGORIES.find(c => c.value === label);
    return match?.emoji || "📝";
}

/** Extra fields the expense form shows for a category (§4.1). */
export function categoryFields(category: string): { worker: boolean; quantity: boolean; vendor: boolean } {
    const label = normalizeExpenseCategory(category);
    if (label === "Labour") return { worker: true, quantity: false, vendor: false };
    if (label === "Material") return { worker: false, quantity: true, vendor: true };
    return { worker: false, quantity: false, vendor: true };
}

export interface ExpenseLike {
    amount: number | string;
    settled?: boolean;
}

export interface AllocationLike {
    amount: number | string;
}

export interface FundSummary {
    /** Sum of every allocation added. */
    totalAllocated: number;
    /** Sum of expenses that have been marked settled (deducted from the fund). */
    settledTotal: number;
    /** Sum of expenses still awaiting settlement. */
    pendingTotal: number;
    /** totalAllocated - settledTotal. Negative means the fund was overspent. */
    remaining: number;
    /** True when settled expenses exceed the allocated amount. */
    isOverspent: boolean;
    /** Amount by which the fund was exceeded (0 when not overspent). */
    overspentBy: number;
}

const toNumber = (v: number | string | undefined | null): number => {
    const n = Number(v ?? 0);
    return Number.isFinite(n) ? n : 0;
};

export const sumAmounts = (items: { amount: number | string }[]): number =>
    items.reduce((sum, i) => sum + toNumber(i.amount), 0);

/**
 * Computes the allocated-fund summary given all allocations and all expenses.
 * Only *settled* expenses are deducted from the allocated amount.
 */
export function calculateFundSummary(
    allocations: AllocationLike[],
    expenses: ExpenseLike[]
): FundSummary {
    const totalAllocated = sumAmounts(allocations);
    const settledTotal = sumAmounts(expenses.filter(e => e.settled === true));
    const pendingTotal = sumAmounts(expenses.filter(e => e.settled !== true));
    const remaining = totalAllocated - settledTotal;

    return {
        totalAllocated,
        settledTotal,
        pendingTotal,
        remaining,
        isOverspent: remaining < 0,
        overspentBy: remaining < 0 ? Math.abs(remaining) : 0,
    };
}

export type ExpenseFilter = "all" | "unsettled" | "settled";

/** Filters an expense list by settlement status. */
export function filterExpenses<T extends ExpenseLike>(expenses: T[], filter: ExpenseFilter): T[] {
    if (filter === "settled") return expenses.filter(e => e.settled === true);
    if (filter === "unsettled") return expenses.filter(e => e.settled !== true);
    return expenses;
}

/**
 * Builds the Firestore update payload for toggling an expense's settled state.
 * `deleteSentinel` is passed in so callers can supply firestore's deleteField().
 */
export function buildSettlementUpdate(
    currentlySettled: boolean | undefined,
    settledBy: string,
    deleteSentinel: unknown,
    now: string = new Date().toISOString()
) {
    const nextSettled = !currentlySettled;
    return nextSettled
        ? { settled: true, settledAt: now, settledBy }
        : { settled: false, settledAt: deleteSentinel, settledBy: deleteSentinel };
}

// -----------------------------------------------------------------
// Finding expenses (§4.13)
// -----------------------------------------------------------------

export interface ExpenseSearch {
    /** Free text: every word must match description, category, building, who logged it, date or amount. */
    query?: string;
    /** "" = all buildings, "general" = not tied to a building, else a building id. */
    buildingId?: string;
    /** "" = all; old spellings ("labour", "common area") match their label. */
    category?: string;
}

export interface SearchableExpense {
    amount: number | string;
    description?: string;
    category?: string;
    buildingId?: string;
    buildingName?: string;
    createdBy?: string;
    date?: string;
}

const norm = (s: unknown) => String(s ?? "").toLowerCase();
/** "₹1,200" / "1200.00" → 1200; null when the word isn't a number. */
const asAmount = (word: string): number | null => {
    const cleaned = word.replace(/[₹,]/g, "").replace(/^rs\.?/i, "");
    return /^\d+(\.\d+)?$/.test(cleaned) ? Number(cleaned) : null;
};

export function searchExpenses<T extends SearchableExpense>(expenses: T[], search: ExpenseSearch): T[] {
    const words = norm(search.query).split(/\s+/).filter(Boolean);
    const category = search.category ? normalizeExpenseCategory(search.category) : "";
    return expenses.filter(e => {
        if (search.buildingId === "general" ? Boolean(e.buildingId) : search.buildingId && e.buildingId !== search.buildingId) return false;
        if (category && normalizeExpenseCategory(e.category) !== category) return false;
        if (words.length === 0) return true;
        const haystack = [e.description, e.category, e.buildingName || "General", e.createdBy, e.date].map(norm).join(" ");
        return words.every(w => {
            const n = asAmount(w);
            if (n !== null && Number(e.amount) === n) return true;
            return haystack.includes(w);
        });
    });
}

/** Distinct categories present in the list (old spellings folded into their label), for the filter dropdown. */
export function expenseCategoriesIn(expenses: { category?: string }[]): string[] {
    const seen = new Set<string>();
    for (const e of expenses) if ((e.category || "").trim()) seen.add(normalizeExpenseCategory(e.category));
    return [...seen].sort((a, b) => a.localeCompare(b));
}

/**
 * The category change `scripts/normalizeExpenseCategories.ts` would make to a
 * stored row, or null when it is already a label. Daily-ledger inflows
 * ("rent", …) aren't expense categories and are left alone, as are deleted rows.
 */
export function categoryFix(
    row: { category?: string; direction?: string; deleted?: boolean },
    collection: "expenses" | "dailyLedger",
): { from: string; to: string } | null {
    if (row.deleted) return null;
    if (collection === "dailyLedger" && row.direction !== "outflow") return null;
    const from = row.category ?? "";
    const to = normalizeExpenseCategory(from);
    return to === from ? null : { from, to };
}
