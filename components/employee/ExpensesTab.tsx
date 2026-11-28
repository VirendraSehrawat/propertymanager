"use client";

import { useState } from "react";
import { doc, updateDoc, addDoc, collection, deleteDoc, deleteField, writeBatch } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { Modal, ReceiptPicker, askReason, confirmAction, toast } from "@/components/ui";
import { useUploadWithProgress, UploadProgressBar } from "@/lib/useUpload";
import { calculateFundSummary, filterExpenses, buildSettlementUpdate, EXPENSE_CATEGORIES, categoryEmoji, expenseCategoriesIn, searchExpenses } from "@/lib/expenses";
import { buildExpenseEdit, buildExpenseWrite, closedDayError, expenseEditError, softDeletePatch, todayLocal } from "@/lib/expenseWrite";
import type { DayClose } from "@/lib/dayClose";
import { rememberBuilding, rememberedBuilding } from "@/lib/prefs";
import type { Allocation, Building, Expense } from "@/types";
import { useSubmitGuard } from "@/lib/useSubmitGuard";
import { commitOrQueue, savedMessage } from "@/lib/offlineQueue";

/** Expenses listed at a time; "Show more" adds another page (§4.13). */
const PAGE_SIZE = 25;

interface ExpensesTabProps {
    allExpenses: Expense[];
    allAllocations: Allocation[];
    buildings: Building[];
    userEmail: string;
    /** End-of-day closes — expenses can't be added to or deleted from a closed day. */
    dayCloses?: DayClose[];
}

/**
 * Expenses tab — logs expenses, tracks allocated funds, and settles
 * expenses against those funds. Extracted from `app/employee/page.tsx`
 * as Section 3 step 3 of `docs/REFACTOR_PLAN.md`.
 *
 * Every expense write is mirrored to the `dailyLedger` collection as an
 * outflow (with cross-linked `expenseId`/`dailyLedgerId` for cascading
 * soft-deletes) so the Daily Ledger view stays consistent.
 */
export function ExpensesTab({ allExpenses, allAllocations, buildings, userEmail, dayCloses = [] }: ExpensesTabProps) {
    const { uploadFile, uploadProgress, isUploading } = useUploadWithProgress();

    const getBuildingName = (buildingId: string) => buildings.find((b) => b.id === buildingId)?.name || "Unknown";

    // --- Expense modal ---
    const [isExpenseModalOpen, setIsExpenseModalOpen] = useState(false);
    const [expenseAmount, setExpenseAmount] = useState("");
    const [expenseCategory, setExpenseCategory] = useState("Maintenance");
    const [expenseDesc, setExpenseDesc] = useState("");
    const [expenseDate, setExpenseDate] = useState("");
    const [expenseBuilding, setExpenseBuilding] = useState("");
    const [expenseReceipt, setExpenseReceipt] = useState<File | null>(null);
    const [isSubmittingExpense, setIsSubmittingExpense] = useState(false);
    /** Set while the modal edits an existing expense (§4.9) instead of adding one. */
    const [editingExpense, setEditingExpense] = useState<Expense | null>(null);
    const submitGuard = useSubmitGuard(); // ignore a double tap on Log Expense (§7.3)

    // --- Allocation modal ---
    const [isAllocationModalOpen, setIsAllocationModalOpen] = useState(false);
    const [allocAmount, setAllocAmount] = useState("");
    const [allocNote, setAllocNote] = useState("");
    const [allocDate, setAllocDate] = useState("");
    const [allocBuilding, setAllocBuilding] = useState("");
    const [isSubmittingAllocation, setIsSubmittingAllocation] = useState(false);
    const [editingAllocationId, setEditingAllocationId] = useState<string | null>(null);

    // --- View filters ---
    const [expenseFilter, setExpenseFilter] = useState<"all" | "unsettled" | "settled">("all");
    const [expenseViewMode, setExpenseViewMode] = useState<"all" | "daily" | "monthly">("all");
    const [expenseSelectedDate, setExpenseSelectedDate] = useState<string>(todayLocal);
    const [expenseSelectedMonth, setExpenseSelectedMonth] = useState<string>(() => todayLocal().slice(0, 7));
    // Search, filters and paging for the list (§4.13).
    const [searchQuery, setSearchQuery] = useState("");
    const [searchBuilding, setSearchBuilding] = useState("");
    const [searchCategory, setSearchCategory] = useState("");
    const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
    const resetPaging = () => setVisibleCount(PAGE_SIZE);

    const resetExpenseForm = () => {
        setEditingExpense(null);
        setExpenseAmount("");
        setExpenseDesc("");
        setExpenseCategory("Maintenance");
        setExpenseDate("");
        setExpenseBuilding("");
        setExpenseReceipt(null);
    };

    const closeExpenseModal = () => {
        setIsExpenseModalOpen(false);
        resetExpenseForm();
    };

    const openEditExpense = (exp: Expense) => {
        const blocked = expenseEditError(exp, { amount: Number(exp.amount), description: exp.description || "-", date: exp.date }, dayCloses);
        if (blocked) { toast.error(blocked); return; }
        setEditingExpense(exp);
        setExpenseAmount(String(exp.amount ?? ""));
        // Old Daily outflows were saved lower-case ("labour"); show the matching list entry when there is one.
        const known = EXPENSE_CATEGORIES.find((c) => c.value.toLowerCase() === (exp.category || "").toLowerCase());
        setExpenseCategory(known ? known.value : exp.category || "Other");
        setExpenseDesc(exp.description || "");
        setExpenseDate(exp.date || todayLocal());
        setExpenseBuilding(exp.buildingId || "");
        setExpenseReceipt(null);
        setIsExpenseModalOpen(true);
    };

    const openAddExpense = () => {
        resetExpenseForm();
        setIsExpenseModalOpen(true);
        setExpenseDate(todayLocal());
        const lastBuilding = rememberedBuilding();
        setExpenseBuilding(buildings.some((b) => b.id === lastBuilding) ? lastBuilding : "");
    };

    const openAddAllocation = () => {
        setIsAllocationModalOpen(true);
        setAllocDate(todayLocal());
    };

    const openEditAllocation = (a: Allocation) => {
        setEditingAllocationId(a.id);
        setAllocAmount(String(a.amount ?? ""));
        setAllocNote(a.note || "");
        setAllocDate(a.date || (a.createdAt ? a.createdAt.slice(0, 10) : todayLocal()));
        setAllocBuilding(a.buildingId || "");
        setIsAllocationModalOpen(true);
    };

    const closeAllocationModal = () => {
        setIsAllocationModalOpen(false);
        setEditingAllocationId(null);
        setAllocAmount("");
        setAllocNote("");
        setAllocDate("");
        setAllocBuilding("");
    };

    // Writes to `expenses` and mirrors to `dailyLedger` in ONE batch with
    // pre-minted ids, cross-linked (`expenses.dailyLedgerId` <-> `dailyLedger.expenseId`)
    // so soft-delete cascades across both and a dropped connection never
    // leaves half an expense behind.
    const handleSaveExpense = (e: React.FormEvent) => submitGuard(async () => {
        e.preventDefault();
        if (!expenseAmount || !expenseDesc) return;
        const dateStr = expenseDate || todayLocal();
        if (editingExpense) return saveExpenseEdit(editingExpense, dateStr);
        const closed = closedDayError(dateStr, dayCloses);
        if (closed) { toast.error(closed); return; }
        setIsSubmittingExpense(true);
        try {
            let receiptUrl = "";
            if (expenseReceipt) {
                receiptUrl = await uploadFile(`expense_receipts/${new Date().getTime()}_${expenseReceipt.name}`, expenseReceipt);
            }
            const expenseRef = doc(collection(db, "expenses"));
            const ledgerRef = doc(collection(db, "dailyLedger"));
            const { expense, ledger } = buildExpenseWrite({
                expenseId: expenseRef.id,
                ledgerId: ledgerRef.id,
                amount: Number(expenseAmount),
                category: expenseCategory,
                description: expenseDesc,
                date: dateStr,
                buildingId: expenseBuilding,
                buildingName: expenseBuilding ? getBuildingName(expenseBuilding) : "General",
                receiptUrl,
                createdBy: userEmail,
                now: new Date().toISOString(),
            });
            const batch = writeBatch(db);
            batch.set(expenseRef, expense);
            batch.set(ledgerRef, ledger);
            const outcome = await commitOrQueue(batch.commit());

            closeExpenseModal();
            toast.success(savedMessage(outcome, "Expense logged (also visible in Daily Ledger)."));
        } catch (error) {
            console.error(error);
            toast.error("Failed to log expense.");
        } finally {
            setIsSubmittingExpense(false);
        }
    });

    // Edits the expense and its Daily-ledger mirror in one batch; the old values
    // are kept in `editHistory` (§4.9). Settled expenses and closed days are refused.
    const saveExpenseEdit = async (exp: Expense, dateStr: string) => {
        const input = {
            amount: Number(expenseAmount),
            category: expenseCategory,
            description: expenseDesc,
            date: dateStr,
            buildingId: expenseBuilding,
            buildingName: expenseBuilding ? getBuildingName(expenseBuilding) : "General",
        };
        const blocked = expenseEditError(exp, input, dayCloses);
        if (blocked) { toast.error(blocked); return; }
        setIsSubmittingExpense(true);
        try {
            const receiptUrl = expenseReceipt
                ? await uploadFile(`expense_receipts/${new Date().getTime()}_${expenseReceipt.name}`, expenseReceipt)
                : undefined;
            const edit = buildExpenseEdit(exp, { ...input, receiptUrl }, userEmail, new Date().toISOString());
            if (!edit) { toast.success("Nothing changed."); closeExpenseModal(); return; }
            const batch = writeBatch(db);
            batch.update(doc(db, "expenses", exp.id), edit.expensePatch);
            if (exp.dailyLedgerId && edit.ledgerPatch) batch.update(doc(db, "dailyLedger", exp.dailyLedgerId), edit.ledgerPatch);
            const outcome = await commitOrQueue(batch.commit());
            closeExpenseModal();
            toast.success(savedMessage(outcome, `Expense updated (${edit.changed.filter((k) => k !== "buildingName").join(", ")}).`));
        } catch (error) {
            console.error(error);
            toast.error("Failed to update expense.");
        } finally {
            setIsSubmittingExpense(false);
        }
    };

    const handleSoftDeleteExpense = async (exp: Expense) => {
        if (exp.deleted) return;
        const closed = closedDayError(exp.date, dayCloses);
        if (closed) { toast.error(closed); return; }
        const trimmed = await askReason({ title: `Delete expense of ₹${Number(exp.amount).toLocaleString()}?`, message: exp.description });
        if (!trimmed) return;
        try {
            // Expense and its Daily-ledger mirror are deleted together.
            const patch = softDeletePatch(userEmail, trimmed, new Date().toISOString());
            const batch = writeBatch(db);
            batch.update(doc(db, "expenses", exp.id), patch);
            if (exp.dailyLedgerId) batch.update(doc(db, "dailyLedger", exp.dailyLedgerId), patch);
            toast.success(savedMessage(await commitOrQueue(batch.commit()), "Expense deleted (and removed from the Daily ledger)."));
        } catch (error) { console.error(error); toast.error("Failed to delete expense."); }
    };

    const handleAddAllocation = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!allocAmount) return;
        setIsSubmittingAllocation(true);
        try {
            const payload = {
                amount: Number(allocAmount),
                note: allocNote || "",
                date: allocDate || todayLocal(),
                buildingId: allocBuilding || "",
                buildingName: allocBuilding ? getBuildingName(allocBuilding) : "General",
            };
            if (editingAllocationId) {
                await updateDoc(doc(db, "allocations", editingAllocationId), {
                    ...payload,
                    updatedBy: userEmail,
                    updatedAt: new Date().toISOString(),
                });
                toast.success("Allocation updated.");
            } else {
                await addDoc(collection(db, "allocations"), {
                    ...payload,
                    createdBy: userEmail,
                    createdAt: new Date().toISOString(),
                });
                toast.success("Allocated amount added.");
            }
            closeAllocationModal();
        } catch (error) {
            console.error(error);
            toast.error("Failed to save allocation.");
        } finally {
            setIsSubmittingAllocation(false);
        }
    };

    const handleDeleteAllocation = async (a: Allocation) => {
        if (!(await confirmAction({
            title: `Delete allocation of ₹${Number(a.amount).toLocaleString()}?`,
            message: `${a.note || "No note"}\n\nThis will reduce the total allocated fund.`,
            confirmLabel: "Delete",
            destructive: true,
        }))) return;
        try {
            await deleteDoc(doc(db, "allocations", a.id));
        } catch (error) { console.error(error); toast.error("Failed to delete allocation."); }
    };

    // Settling is applied straight away with an Undo, instead of a blocking confirm.
    const handleToggleExpenseSettled = async (exp: Expense, opts: { undo?: boolean } = {}) => {
        try {
            await commitOrQueue(updateDoc(doc(db, "expenses", exp.id), buildSettlementUpdate(exp.settled, userEmail, deleteField()) as Record<string, unknown>));
            if (!opts.undo) {
                const settledNow = !exp.settled;
                toast.success(
                    settledNow ? `Settled ₹${Number(exp.amount).toLocaleString()} — deducted from the fund.` : "Marked as not settled.",
                    { action: { label: "Undo", onClick: () => handleToggleExpenseSettled({ ...exp, settled: settledNow }, { undo: true }) } },
                );
            }
        } catch (error) { console.error(error); toast.error("Failed to update expense."); }
    };

    return (
        <div className="space-y-4">
            <div className="bg-white rounded-xl shadow-sm border border-amber-200 overflow-hidden">
                <div className="bg-amber-50 px-5 py-4 border-b border-amber-200 flex justify-between items-center">
                    <div>
                        <h2 className="text-lg font-bold text-amber-800">💰 Expense Tracker</h2>
                        <p className="text-xs text-amber-600 mt-1">Log maintenance, supplies & other expenses</p>
                    </div>
                    <div className="flex gap-2">
                        <button onClick={openAddAllocation} className="text-sm bg-emerald-600 text-white px-3 py-2 rounded-lg font-bold hover:bg-emerald-700 transition">+ Allocate</button>
                        <button onClick={openAddExpense} className="text-sm bg-amber-600 text-white px-4 py-2 rounded-lg font-bold hover:bg-amber-700 transition">+ Add</button>
                    </div>
                </div>
                <div className="p-4 space-y-4">
                    {/* Allocated Fund Summary */}
                    {(() => {
                        const { totalAllocated, settledTotal, pendingTotal, remaining, isOverspent, overspentBy } = calculateFundSummary(allAllocations, allExpenses);
                        return (
                            <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4">
                                <div className="flex justify-between items-center mb-3">
                                    <h3 className="text-sm font-bold text-emerald-800">🏦 Allocated Fund</h3>
                                    <span className="text-[10px] text-emerald-600">{allAllocations.length} allocation(s)</span>
                                </div>
                                <div className="grid grid-cols-3 gap-2 text-center">
                                    <div>
                                        <p className="text-[10px] font-bold text-gray-500 uppercase">Allocated</p>
                                        <p className="text-base font-bold text-emerald-700">₹{totalAllocated.toLocaleString()}</p>
                                    </div>
                                    <div>
                                        <p className="text-[10px] font-bold text-gray-500 uppercase">Settled</p>
                                        <p className="text-base font-bold text-red-600">−₹{settledTotal.toLocaleString()}</p>
                                    </div>
                                    <div>
                                        <p className="text-[10px] font-bold text-gray-500 uppercase">Remaining</p>
                                        <p className={`text-base font-bold ${isOverspent ? "text-red-700" : "text-emerald-800"}`}>₹{remaining.toLocaleString()}</p>
                                    </div>
                                </div>
                                {pendingTotal > 0 && (
                                    <p className="text-[10px] text-amber-700 bg-amber-100 rounded px-2 py-1 mt-3 text-center">⏳ ₹{pendingTotal.toLocaleString()} in unsettled expenses pending</p>
                                )}
                                {isOverspent && (
                                    <p className="text-[10px] text-red-700 bg-red-100 rounded px-2 py-1 mt-2 text-center font-bold">⚠️ Allocated fund exceeded by ₹{overspentBy.toLocaleString()}</p>
                                )}
                                {allAllocations.length > 0 && (
                                    <details className="mt-3">
                                        <summary className="text-[10px] font-bold text-emerald-700 uppercase cursor-pointer hover:text-emerald-900">📜 Allocation History</summary>
                                        <div className="mt-2 space-y-1.5 max-h-40 overflow-y-auto">
                                            {allAllocations.map((a) => (
                                                <div key={a.id} className="flex justify-between items-center bg-white rounded-lg px-2.5 py-2 border border-emerald-100">
                                                    <div className="min-w-0">
                                                        <p className="text-xs font-medium text-gray-800 truncate">{a.note || "Fund allocation"}</p>
                                                        <p className="text-[10px] text-gray-500">{a.buildingName || "General"} · {a.date || new Date(a.createdAt).toLocaleDateString()}</p>
                                                    </div>
                                                    <div className="flex items-center gap-1.5 shrink-0">
                                                        <p className="text-sm font-bold text-emerald-700">+₹{Number(a.amount).toLocaleString()}</p>
                                                        <button type="button" onClick={() => openEditAllocation(a)} title="Edit" className="text-[10px] px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100">✏️</button>
                                                        <button type="button" onClick={() => handleDeleteAllocation(a)} title="Delete" className="text-[10px] px-1.5 py-0.5 rounded bg-red-50 text-red-700 border border-red-200 hover:bg-red-100">🗑</button>
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    </details>
                                )}
                            </div>
                        );
                    })()}

                    {/* Summary */}
                    {(() => {
                        // The top-left tile follows the view-mode picker so the
                        // employee can audit any past month at a glance. When
                        // "All" is selected it still shows the current calendar
                        // month for a quick snapshot.
                        const scopeIso =
                            expenseViewMode === "monthly"
                                ? expenseSelectedMonth
                                : expenseViewMode === "daily"
                                ? expenseSelectedDate.slice(0, 7)
                                : todayLocal().slice(0, 7);
                        const scopeExpenses = allExpenses.filter((e) =>
                            (e.date || e.createdAt || "").startsWith(scopeIso),
                        );
                        const scopeTotal = scopeExpenses.reduce((s, e) => s + Number(e.amount || 0), 0);
                        const scopeSettled = scopeExpenses
                            .filter((e) => e.settled === true)
                            .reduce((s, e) => s + Number(e.amount || 0), 0);
                        const scopePending = scopeTotal - scopeSettled;
                        const allTotal = allExpenses.reduce((s, e) => s + Number(e.amount || 0), 0);
                        const scopeLabel = new Date(scopeIso + "-01").toLocaleDateString("en-IN", {
                            month: "short",
                            year: "numeric",
                        });
                        return (
                            <div className="space-y-2">
                                <div className="grid grid-cols-2 gap-3">
                                    <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-center">
                                        <p className="text-[10px] font-bold text-amber-600 uppercase">{scopeLabel}</p>
                                        <p className="text-xl font-bold text-amber-800">₹{scopeTotal.toLocaleString()}</p>
                                        <p className="text-[10px] text-amber-500">{scopeExpenses.length} entries</p>
                                    </div>
                                    <div className="bg-gray-50 border border-gray-200 rounded-xl p-3 text-center">
                                        <p className="text-[10px] font-bold text-gray-600 uppercase">All Time</p>
                                        <p className="text-xl font-bold text-gray-800">₹{allTotal.toLocaleString()}</p>
                                        <p className="text-[10px] text-gray-500">{allExpenses.length} entries</p>
                                    </div>
                                </div>
                                {scopeTotal > 0 && (
                                    <div className="grid grid-cols-2 gap-2 text-[10px]">
                                        <div className="bg-green-50 border border-green-200 rounded-lg py-1.5 px-2 flex justify-between">
                                            <span className="font-bold text-green-700">✓ Settled</span>
                                            <span className="font-bold text-green-800">₹{scopeSettled.toLocaleString()}</span>
                                        </div>
                                        <div className="bg-orange-50 border border-orange-200 rounded-lg py-1.5 px-2 flex justify-between">
                                            <span className="font-bold text-orange-700">⏳ Pending</span>
                                            <span className="font-bold text-orange-800">₹{scopePending.toLocaleString()}</span>
                                        </div>
                                    </div>
                                )}
                            </div>
                        );
                    })()}

                    {/* View mode toggle */}
                    <div className="flex gap-2">
                        {(["all", "daily", "monthly"] as const).map((v) => (
                            <button key={v} onClick={() => setExpenseViewMode(v)} className={`flex-1 text-xs font-bold py-2 rounded-lg capitalize transition ${expenseViewMode === v ? "bg-teal-600 text-white" : "bg-gray-100 text-gray-600 hover:bg-gray-200"}`}>
                                {v === "all" ? "🗂 All" : v === "daily" ? "📅 Daily" : "🗓 Monthly"}
                            </button>
                        ))}
                    </div>

                    {expenseViewMode === "daily" && (
                        <input type="date" value={expenseSelectedDate} onChange={(e) => setExpenseSelectedDate(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" />
                    )}
                    {expenseViewMode === "monthly" && (
                        <div className="flex items-center gap-2">
                            <button
                                type="button"
                                onClick={() => {
                                    const [y, m] = expenseSelectedMonth.split("-").map(Number);
                                    const d = new Date(y, m - 2, 1);
                                    setExpenseSelectedMonth(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
                                }}
                                className="w-9 h-9 rounded-md bg-gray-100 border border-gray-300 text-gray-700 font-bold hover:bg-gray-200"
                                title="Previous month"
                            >‹</button>
                            <input
                                type="month"
                                value={expenseSelectedMonth}
                                max={todayLocal().slice(0, 7)}
                                onChange={(e) => setExpenseSelectedMonth(e.target.value)}
                                className="flex-1 px-3 py-2 border border-gray-300 rounded-lg text-sm"
                            />
                            <button
                                type="button"
                                onClick={() => {
                                    const [y, m] = expenseSelectedMonth.split("-").map(Number);
                                    const d = new Date(y, m, 1);
                                    const nowYm = todayLocal().slice(0, 7);
                                    const nextYm = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
                                    if (nextYm <= nowYm) setExpenseSelectedMonth(nextYm);
                                }}
                                disabled={expenseSelectedMonth >= todayLocal().slice(0, 7)}
                                className="w-9 h-9 rounded-md bg-gray-100 border border-gray-300 text-gray-700 font-bold hover:bg-gray-200 disabled:opacity-40 disabled:cursor-not-allowed"
                                title="Next month"
                            >›</button>
                        </div>
                    )}

                    <div className="flex gap-2">
                        {(["all", "unsettled", "settled"] as const).map((f) => (
                            <button key={f} onClick={() => setExpenseFilter(f)} className={`flex-1 text-xs font-bold py-2 rounded-lg capitalize transition ${expenseFilter === f ? "bg-amber-600 text-white" : "bg-gray-100 text-gray-600 hover:bg-gray-200"}`}>{f}</button>
                        ))}
                    </div>

                    {/* Search and filters (§4.13) */}
                    <div className="space-y-2">
                        <input
                            type="search"
                            value={searchQuery}
                            onChange={(e) => { setSearchQuery(e.target.value); resetPaging(); }}
                            placeholder="🔍 Search description, vendor, amount…"
                            aria-label="Search expenses"
                            className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
                        />
                        <div className="grid grid-cols-2 gap-2">
                            <select aria-label="Filter by building" value={searchBuilding} onChange={(e) => { setSearchBuilding(e.target.value); resetPaging(); }} className="px-2 py-2 border border-gray-300 rounded-lg text-xs">
                                <option value="">All buildings</option>
                                <option value="general">General</option>
                                {buildings.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                            </select>
                            <select aria-label="Filter by category" value={searchCategory} onChange={(e) => { setSearchCategory(e.target.value); resetPaging(); }} className="px-2 py-2 border border-gray-300 rounded-lg text-xs">
                                <option value="">All categories</option>
                                {expenseCategoriesIn(allExpenses).map((c) => <option key={c} value={c}>{categoryEmoji(c)} {c}</option>)}
                            </select>
                        </div>
                    </div>

                    {/* Category breakdown — only in daily/monthly view */}
                    {expenseViewMode !== "all" && (() => {
                        const scoped = allExpenses.filter((e) => {
                            const d = e.date || (e.createdAt || "").slice(0, 10);
                            if (expenseViewMode === "daily") return d === expenseSelectedDate;
                            return (d || "").startsWith(expenseSelectedMonth);
                        });
                        if (scoped.length === 0) return null;
                        const byCat = new Map<string, { total: number; count: number }>();
                        scoped.forEach((e) => {
                            const key = e.category || "Other";
                            const prev = byCat.get(key) || { total: 0, count: 0 };
                            byCat.set(key, { total: prev.total + Number(e.amount || 0), count: prev.count + 1 });
                        });
                        const rows = Array.from(byCat.entries())
                            .map(([category, v]) => ({ category, ...v }))
                            .sort((a, b) => b.total - a.total);
                        const scopedTotal = rows.reduce((s, r) => s + r.total, 0);
                        return (
                            <details className="bg-indigo-50 border border-indigo-200 rounded-xl p-3" open>
                                <summary className="text-xs font-bold text-indigo-800 uppercase cursor-pointer flex justify-between items-center">
                                    <span>📊 By Category</span>
                                    <span className="text-[10px] font-normal text-indigo-600">
                                        {rows.length} categor{rows.length === 1 ? "y" : "ies"} · ₹{scopedTotal.toLocaleString()}
                                    </span>
                                </summary>
                                <div className="mt-2 space-y-1.5">
                                    {rows.map(({ category, total, count }) => {
                                        const pct = scopedTotal > 0 ? Math.round((total / scopedTotal) * 100) : 0;
                                        return (
                                            <div key={category} className="bg-white border border-indigo-100 rounded-lg px-2.5 py-1.5">
                                                <div className="flex justify-between items-center text-xs">
                                                    <span className="font-bold text-gray-800">{categoryEmoji(category)} {category}</span>
                                                    <span className="font-bold text-indigo-700">₹{total.toLocaleString()} <span className="text-[9px] text-gray-400 font-normal">· {count}</span></span>
                                                </div>
                                                <div className="h-1 bg-indigo-100 rounded-full overflow-hidden mt-1">
                                                    <div className="h-full bg-indigo-500" style={{ width: `${pct}%` }} />
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            </details>
                        );
                    })()}

                    {/* Expense List */}
                    <div className="divide-y divide-gray-100 max-h-96 overflow-y-auto">
                        {(() => {
                            const dateScoped = allExpenses.filter((e) => {
                                const d = e.date || (e.createdAt || "").slice(0, 10);
                                if (expenseViewMode === "daily") return d === expenseSelectedDate;
                                if (expenseViewMode === "monthly") return (d || "").startsWith(expenseSelectedMonth);
                                return true;
                            });
                            const searching = Boolean(searchQuery.trim() || searchBuilding || searchCategory);
                            const filtered = searchExpenses(filterExpenses(dateScoped, expenseFilter), { query: searchQuery, buildingId: searchBuilding, category: searchCategory });
                            const scopedTotal = filtered.reduce((s, e) => s + Number(e.amount || 0), 0);
                            const shown = filtered.slice(0, visibleCount);
                            return filtered.length === 0 ? (
                                <p className="text-sm text-gray-500 text-center py-6">{searching ? "No expenses match your search." : `No ${expenseFilter === "all" ? "" : expenseFilter} expenses for this ${expenseViewMode === "daily" ? "day" : expenseViewMode === "monthly" ? "month" : "period"}.`}</p>
                            ) : (
                                <>
                                    {searching && (
                                        <div className="py-2 px-2 bg-amber-50 border border-amber-200 rounded-lg mb-2 flex justify-between items-center">
                                            <span className="text-xs font-bold text-amber-800">{filtered.length} match{filtered.length === 1 ? "" : "es"}</span>
                                            <span className="text-sm font-bold text-amber-800">₹{scopedTotal.toLocaleString()}</span>
                                        </div>
                                    )}
                                    {!searching && expenseViewMode !== "all" && (
                                        <div className="py-2 px-2 bg-teal-50 border border-teal-200 rounded-lg mb-2 flex justify-between items-center">
                                            <span className="text-xs font-bold text-teal-800">{filtered.length} entries {expenseViewMode === "daily" ? `on ${new Date(expenseSelectedDate).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}` : `in ${new Date(expenseSelectedMonth + "-01").toLocaleDateString("en-IN", { month: "long", year: "numeric" })}`}</span>
                                            <span className="text-sm font-bold text-teal-800">₹{scopedTotal.toLocaleString()}</span>
                                        </div>
                                    )}
                                    {shown.map((exp) => (
                                        <div key={exp.id} className={`py-3 flex justify-between items-start gap-3 ${exp.settled ? "opacity-70" : ""}`}>
                                            <div>
                                                <div className="flex items-center gap-2 flex-wrap">
                                                    <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-amber-100 text-amber-700">{categoryEmoji(exp.category)} {exp.category}</span>
                                                    {exp.settled ? (
                                                        <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-green-100 text-green-700">✓ Settled</span>
                                                    ) : (
                                                        <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-orange-100 text-orange-700">Pending</span>
                                                    )}
                                                </div>
                                                <p className={`font-medium text-gray-900 text-sm mt-1 ${exp.settled ? "line-through text-gray-500" : ""}`}>{exp.description}</p>
                                                <p className="text-[10px] text-gray-500">{exp.buildingName || "General"} · {exp.date || new Date(exp.createdAt).toLocaleDateString()}</p>
                                                {exp.createdBy && <p className="text-[10px] text-gray-400">by {exp.createdBy}</p>}
                                                {exp.editedAt && <p className="text-[10px] text-gray-400">✏️ edited {new Date(exp.editedAt).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}{exp.editedBy ? ` by ${exp.editedBy}` : ""}</p>}
                                                {exp.settled && exp.settledAt && <p className="text-[10px] text-green-600">Settled {new Date(exp.settledAt).toLocaleDateString()}{exp.settledBy ? ` by ${exp.settledBy}` : ""}</p>}
                                            </div>
                                            <div className="text-right shrink-0 flex flex-col items-end gap-2">
                                                <p className="font-bold text-red-700">₹{Number(exp.amount).toLocaleString()}</p>
                                                {exp.receiptUrl && <a href={exp.receiptUrl} target="_blank" rel="noopener noreferrer" className="text-[10px] text-blue-600 hover:underline">📎 Receipt</a>}
                                                <div className="flex gap-1">
                                                    <button onClick={() => handleToggleExpenseSettled(exp)} className={`text-xs font-bold px-3 min-h-11 rounded-md transition ${exp.settled ? "bg-gray-100 text-gray-600 hover:bg-gray-200" : "bg-green-600 text-white hover:bg-green-700"}`}>
                                                        {exp.settled ? "Undo" : "✓ Settle"}
                                                    </button>
                                                    {!exp.settled && <button onClick={() => openEditExpense(exp)} title="Edit" aria-label="Edit expense" className="text-xs font-bold px-3 min-h-11 min-w-11 rounded-md bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100 transition">✏️</button>}
                                                    <button onClick={() => handleSoftDeleteExpense(exp)} title="Delete with reason" className="text-xs font-bold px-3 min-h-11 min-w-11 rounded-md bg-red-50 text-red-700 border border-red-200 hover:bg-red-100 transition">🗑</button>
                                                </div>
                                            </div>
                                        </div>
                                    ))}
                                    {filtered.length > shown.length && (
                                        <button type="button" onClick={() => setVisibleCount((n) => n + PAGE_SIZE)} className="w-full py-3 text-xs font-bold text-amber-700 hover:bg-amber-50">
                                            Show more ({filtered.length - shown.length} left)
                                        </button>
                                    )}
                                </>
                            );
                        })()}
                    </div>
                </div>
            </div>

            {/* Allocation modal */}
            <Modal isOpen={isAllocationModalOpen} onClose={closeAllocationModal}>
                <h3 className="text-lg font-bold text-gray-800">🏦 {editingAllocationId ? "Edit Allocated Amount" : "Add Allocated Amount"}</h3>
                <p className="text-xs text-gray-500 mt-1 mb-3">Funds allocated for expenses. Settled expenses are deducted from this amount.</p>
                <form onSubmit={handleAddAllocation} className="space-y-3">
                    <div>
                        <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Amount (₹) *</label>
                        <input type="number" inputMode="decimal" required min="1" value={allocAmount} onChange={(e) => setAllocAmount(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm" placeholder="e.g. 20000" />
                    </div>
                    <div>
                        <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Building</label>
                        <select value={allocBuilding} onChange={(e) => setAllocBuilding(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm">
                            <option value="">General (All Buildings)</option>
                            {buildings.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                        </select>
                    </div>
                    <div>
                        <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Note</label>
                        <input type="text" value={allocNote} onChange={(e) => setAllocNote(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm" placeholder="e.g. Monthly maintenance fund" />
                    </div>
                    <div>
                        <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Date</label>
                        <input type="date" value={allocDate} onChange={(e) => setAllocDate(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm" />
                    </div>
                    <div className="flex gap-2 pt-2 sticky bottom-0 bg-white pb-1">
                        <button type="button" onClick={closeAllocationModal} className="flex-1 py-2 border border-gray-300 rounded-md text-sm text-gray-600">Cancel</button>
                        <button type="submit" disabled={isSubmittingAllocation} className="flex-1 py-2 bg-emerald-600 text-white rounded-md text-sm font-medium hover:bg-emerald-700 disabled:bg-emerald-400">{isSubmittingAllocation ? "Saving..." : (editingAllocationId ? "Save Changes" : "Add Allocation")}</button>
                    </div>
                </form>
            </Modal>

            {/* Expense modal */}
            <Modal isOpen={isExpenseModalOpen} onClose={closeExpenseModal}>
                <h3 className="text-lg font-bold text-gray-800">{editingExpense ? "✏️ Edit Expense" : "💰 Log Expense"}</h3>
                {editingExpense && <p className="text-xs text-gray-500 mt-1">The Daily ledger entry is updated too, and the old values are kept in the history.</p>}
                <form onSubmit={handleSaveExpense} className="space-y-3 mt-3">
                    <div>
                        <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Amount (₹) *</label>
                        <input type="number" inputMode="decimal" required min="1" value={expenseAmount} onChange={(e) => setExpenseAmount(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm" placeholder="e.g. 500" />
                    </div>
                    <div>
                        <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Category</label>
                        <select value={expenseCategory} onChange={(e) => setExpenseCategory(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm">
                            {EXPENSE_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.emoji} {c.value}</option>)}
                            {/* Keep an old category that isn't in the list, so editing doesn't silently change it. */}
                            {!EXPENSE_CATEGORIES.some((c) => c.value === expenseCategory) && <option value={expenseCategory}>{categoryEmoji(expenseCategory)} {expenseCategory}</option>}
                        </select>
                    </div>
                    <div>
                        <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Building</label>
                        <select value={expenseBuilding} onChange={(e) => { setExpenseBuilding(e.target.value); rememberBuilding(e.target.value); }} className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm">
                            <option value="">General (All Buildings)</option>
                            {buildings.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                        </select>
                    </div>
                    <div>
                        <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Description *</label>
                        <textarea required value={expenseDesc} onChange={(e) => setExpenseDesc(e.target.value)} rows={2} className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm" placeholder="What was the expense for?" />
                    </div>
                    <div>
                        <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Date</label>
                        <input type="date" value={expenseDate} onChange={(e) => setExpenseDate(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm" />
                    </div>
                    <ReceiptPicker file={expenseReceipt} onChange={setExpenseReceipt} currentUrl={editingExpense?.receiptUrl} />
                    {isUploading && <UploadProgressBar progress={uploadProgress} />}
                    <div className="flex gap-2 pt-2 sticky bottom-0 bg-white pb-1">
                        <button type="button" onClick={closeExpenseModal} className="flex-1 py-2 border border-gray-300 rounded-md text-sm text-gray-600">Cancel</button>
                        <button type="submit" disabled={isSubmittingExpense || isUploading} className="flex-1 py-2 bg-amber-600 text-white rounded-md text-sm font-medium hover:bg-amber-700 disabled:bg-amber-400">{isSubmittingExpense ? "Saving..." : editingExpense ? "Save Changes" : "Log Expense"}</button>
                    </div>
                </form>
            </Modal>
        </div>
    );
}
