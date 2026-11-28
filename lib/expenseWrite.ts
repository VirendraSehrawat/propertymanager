/**
 * Writing expenses (§4.4 / §4.5 of `docs/EMPLOYEE_WORKFLOW_IMPROVEMENTS.md`).
 *
 * Every expense has a mirrored `dailyLedger` outflow, cross-linked both ways
 * (`expenses.dailyLedgerId` ↔ `dailyLedger.expenseId`). These helpers build
 * both documents so callers can commit them in ONE `writeBatch` with pre-minted
 * ids — no half-written expense if the connection drops — and build the soft
 * delete that is applied to both. Dates are local (IST), not UTC, and closed
 * days (`dayCloses`, §3.3) are refused.
 *
 * Pure and framework-free so the payloads can be unit-tested.
 */

import { isDayClosed, type DayClose } from "@/lib/dayClose";
import { localDateKey } from "@/lib/payments";
import { normalizeExpenseCategory } from "@/lib/expenses";

/** How an expense was paid (§4.6). Only "cash" comes out of the cash in hand at day close. */
export type PaidFrom = "cash" | "upi" | "owner";
export const PAID_FROM_OPTIONS: { value: PaidFrom; label: string }[] = [
    { value: "cash", label: "💵 Cash in hand" },
    { value: "upi", label: "📱 UPI / bank" },
    { value: "owner", label: "🏦 Owner paid directly" },
];
export const normalizePaidFrom = (v: unknown): PaidFrom => (v === "upi" || v === "owner" ? v : "cash");

/** Optional details the shared expense form collects (§4.1). Empty values aren't stored. */
export interface ExpenseDetails {
    unitId?: string;
    unitNumber?: string;
    tenantName?: string;
    workerName?: string;
    hoursWorked?: number;
    quantity?: number;
    vendor?: string;
    paidFrom?: PaidFrom;
}

/** Only the details that have a value, so documents don't fill up with empty fields. */
export function expenseDetailFields(d: ExpenseDetails): Record<string, string | number> {
    const out: Record<string, string | number> = {};
    for (const key of ["unitId", "unitNumber", "tenantName", "workerName", "vendor"] as const) {
        const v = (d[key] || "").trim();
        if (v) out[key] = v;
    }
    for (const key of ["hoursWorked", "quantity"] as const) {
        const v = Number(d[key]);
        if (Number.isFinite(v) && v > 0) out[key] = v;
    }
    // Stored only when not cash, so older rows and cash rows look the same.
    if (d.paidFrom && d.paidFrom !== "cash") out.paidFrom = d.paidFrom;
    return out;
}

export interface ExpenseWriteInput extends ExpenseDetails {
    expenseId: string;
    ledgerId: string;
    amount: number;
    category: string;
    description: string;
    /** YYYY-MM-DD; defaults to today's local date. */
    date?: string;
    buildingId?: string;
    buildingName?: string;
    receiptUrl?: string;
    createdBy: string;
    /** ISO timestamp. */
    now: string;
    /** Where it was entered, e.g. "admin-expense" or "dailyLedger". */
    source?: string;
}

/** Today's date in the device's local time zone (IST for staff). */
export const todayLocal = () => localDateKey(new Date());

/** The expense document and its `dailyLedger` mirror, already cross-linked. */
export function buildExpenseWrite(input: ExpenseWriteInput): { expense: Record<string, unknown>; ledger: Record<string, unknown> } {
    const date = input.date || localDateKey(new Date(input.now));
    const buildingName = input.buildingName || "General";
    // One label in both collections (§4.1), so "By category" never splits the same spend.
    const category = normalizeExpenseCategory(input.category);
    const details = expenseDetailFields(input);
    const extra = {
        ...(input.receiptUrl ? { receiptUrl: input.receiptUrl } : {}),
        ...(input.source ? { source: input.source } : {}),
    };
    return {
        expense: {
            amount: input.amount,
            category,
            // The Daily form allows an empty description; the expense list needs something to show.
            description: input.description.trim() || category,
            date,
            buildingId: input.buildingId || "",
            buildingName,
            dailyLedgerId: input.ledgerId,
            ...details,
            ...extra,
            createdBy: input.createdBy,
            createdAt: input.now,
        },
        ledger: {
            date,
            direction: "outflow",
            category,
            buildingId: input.buildingId || "",
            buildingName,
            unitId: "",
            unitNumber: "",
            ...details,
            amount: input.amount,
            description: input.description.trim(),
            expenseId: input.expenseId,
            ...extra,
            createdBy: input.createdBy,
            createdAt: input.now,
        },
    };
}

/** Message when an expense can't be saved / deleted on this date, or null when it can. */
export function closedDayError(date: string, closes: Pick<DayClose, "date" | "status">[]): string | null {
    return isDayClosed(closes, date)
        ? `${date} is closed in the Daily ledger. Pick another date, or ask the admin to reopen that day.`
        : null;
}

/** Soft-delete patch applied to the expense and its `dailyLedger` mirror (rules require who + when). */
export function softDeletePatch(by: string, reason: string, now: string) {
    return { deleted: true, deleteReason: reason.trim(), deletedBy: by, deletedAt: now } as const;
}

export interface MirrorRow {
    id: string;
    direction?: string;
    expenseId?: string;
    deleted?: boolean;
    amount?: number;
    date?: string;
    description?: string;
}

export interface ExpenseDocLike {
    id: string;
    deleted?: boolean;
}

/**
 * Daily-ledger outflows still counted although their expense is gone: the
 * expense was hard-deleted (old admin 🗑), or soft-deleted without the
 * cascade reaching the mirror. They distort the Daily totals and day closes.
 */
export function orphanedExpenseMirrors<R extends MirrorRow>(ledger: R[], expenses: ExpenseDocLike[]): R[] {
    const byId = new Map(expenses.map(e => [e.id, e]));
    return ledger.filter(r => {
        if (r.direction !== "outflow" || r.deleted || !r.expenseId) return false;
        const exp = byId.get(r.expenseId);
        return !exp || exp.deleted === true;
    });
}

// -----------------------------------------------------------------
// Editing an expense (§4.9)
// -----------------------------------------------------------------

/** Fields staff may change on an expense. */
export interface ExpenseEditInput extends Omit<ExpenseDetails, "tenantName"> {
    amount: number;
    category: string;
    description: string;
    date: string;
    buildingId: string;
    buildingName: string;
    /** New receipt URL; leave undefined to keep the current one. */
    receiptUrl?: string;
}

export interface EditableExpense extends Omit<ExpenseDetails, "tenantName"> {
    amount: number;
    category: string;
    description: string;
    date: string;
    buildingId?: string;
    buildingName?: string;
    receiptUrl?: string;
    settled?: boolean;
    deleted?: boolean;
    dailyLedgerId?: string;
    editHistory?: ExpenseEditRecord[];
}

/** One entry of `expenses.editHistory`: who changed what, with the old values. */
export interface ExpenseEditRecord {
    at: string;
    by: string;
    previous: Partial<Record<keyof ExpenseEditInput, string | number>>;
}

const EDIT_FIELDS: (keyof ExpenseEditInput)[] = [
    "amount", "category", "description", "date", "buildingId", "buildingName", "receiptUrl",
    "unitId", "unitNumber", "workerName", "hoursWorked", "quantity", "vendor", "paidFrom",
];

/**
 * Why this edit can't be saved by staff, or null. Settled (approved) expenses
 * and closed days need an admin; the new date must not be closed either.
 */
export function expenseEditError(
    exp: Pick<EditableExpense, "settled" | "deleted" | "date">,
    input: Pick<ExpenseEditInput, "amount" | "description" | "date">,
    closes: Pick<DayClose, "date" | "status">[],
): string | null {
    if (exp.deleted) return "This expense was deleted.";
    if (exp.settled) return "Settled expenses can only be changed by an admin. Undo the settle first if it was a mistake.";
    if (!Number.isFinite(input.amount) || input.amount <= 0) return "Amount must be more than 0.";
    if (!input.description.trim()) return "Description is required.";
    return closedDayError(exp.date, closes) ?? (input.date !== exp.date ? closedDayError(input.date, closes) : null);
}

/**
 * Patches for the expense and its `dailyLedger` mirror, or null when nothing
 * changed. The old values go into `editHistory` so nothing is lost; the
 * mirror's category stays lower-cased like `buildExpenseWrite`.
 */
export function buildExpenseEdit(
    exp: EditableExpense,
    input: ExpenseEditInput,
    by: string,
    now: string,
): { expensePatch: Record<string, unknown>; ledgerPatch: Record<string, unknown> | null; changed: (keyof ExpenseEditInput)[] } | null {
    const next: ExpenseEditInput = {
        ...input,
        category: normalizeExpenseCategory(input.category),
        description: input.description.trim(),
        paidFrom: normalizePaidFrom(input.paidFrom),
        buildingName: input.buildingName || "General",
        receiptUrl: input.receiptUrl ?? exp.receiptUrl,
    };
    const before: Record<keyof ExpenseEditInput, string | number | undefined> = {
        amount: Number(exp.amount),
        category: exp.category,
        description: exp.description,
        date: exp.date,
        buildingId: exp.buildingId || "",
        buildingName: exp.buildingName || "General",
        receiptUrl: exp.receiptUrl,
        unitId: exp.unitId,
        unitNumber: exp.unitNumber,
        workerName: exp.workerName,
        hoursWorked: exp.hoursWorked,
        quantity: exp.quantity,
        vendor: exp.vendor,
        paidFrom: normalizePaidFrom(exp.paidFrom),
    };
    // Details only count as changed when the form actually supplied them.
    const empty = (v: unknown) => v === undefined || v === null || v === "" || v === 0;
    const changed = EDIT_FIELDS.filter(k => {
        if (k !== "amount" && empty(next[k]) && empty(before[k])) return false;
        return (next[k] ?? "") !== (before[k] ?? "");
    });
    if (changed.length === 0) return null;

    const previous: ExpenseEditRecord["previous"] = {};
    changed.forEach(k => { previous[k] = before[k] ?? ""; });
    const record: ExpenseEditRecord = { at: now, by, previous };

    const detailChanges: Record<string, string | number> = {};
    for (const k of ["unitId", "unitNumber", "workerName", "hoursWorked", "quantity", "vendor", "paidFrom"] as const) {
        if (changed.includes(k)) detailChanges[k] = next[k] ?? "";
    }
    const fields = {
        amount: next.amount,
        description: next.description,
        date: next.date,
        buildingId: next.buildingId,
        buildingName: next.buildingName,
        ...detailChanges,
        ...(next.receiptUrl ? { receiptUrl: next.receiptUrl } : {}),
    };
    return {
        changed,
        expensePatch: {
            ...fields,
            category: next.category,
            editedBy: by,
            editedAt: now,
            editHistory: [...(exp.editHistory || []), record],
        },
        ledgerPatch: exp.dailyLedgerId
            ? { ...fields, category: next.category, editedBy: by, editedAt: now }
            : null,
    };
}
