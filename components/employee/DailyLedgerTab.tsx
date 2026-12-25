"use client";

import { trackAction } from "@/lib/useUsageTracking";
import { useMemo, useState } from "react";
import { collection, doc, updateDoc, writeBatch } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { COL } from "@/lib/collections";
import { Modal, askReason, toast } from "@/components/ui";
import { ExpenseForm, type ExpenseFormInitial, type ExpenseFormValues } from "@/components/expenses/ExpenseForm";
import { useUploadWithProgress, UploadProgressBar } from "@/lib/useUpload";
import { localDateKey, splitInflowByMode } from "@/lib/payments";
import { isDayClosed, type DayClose } from "@/lib/dayClose";
import { DayClosePanel } from "./DayClosePanel";
import { SecurityDepositedSection } from "./SecurityDepositedSection";
import { SecurityByUnit } from "./SecurityByUnit";
import { isSecurityDepositEntry, isSecurityRefundEntry } from "@/lib/securityDeposits";
import { buildExpenseWrite, softDeletePatch } from "@/lib/expenseWrite";
import { normalizeExpenseCategory } from "@/lib/expenses";
import { rememberedBuilding } from "@/lib/prefs";
import { useSubmitGuard } from "@/lib/useSubmitGuard";
import { commitOrQueue, savedMessage } from "@/lib/offlineQueue";

interface DailyLedgerEntry {
    id: string;
    date: string; // YYYY-MM-DD
    direction: "inflow" | "outflow";
    category: string;
    buildingId?: string;
    buildingName?: string;
    unitId?: string;
    unitNumber?: string;
    tenantName?: string;
    amount: number;
    description?: string;
    workerName?: string;
    hoursWorked?: number;
    quantity?: number;
    vendor?: string;
    receiptUrl?: string;
    createdBy?: string;
    createdAt: string;
    deleted?: boolean;
    expenseId?: string;
    paymentMode?: string;
    paymentReference?: string | null;
    /** Outflows: "upi" / "owner"; missing = cash in hand (§4.6). */
    paidFrom?: string;
    /** Set on inflows written by a Collections payment. */
    invoiceId?: string;
}

interface Building { id: string; name: string; }
interface Unit { id: string; unitNumber: string; buildingId?: string; status?: string; tenantName?: string; tenantEmail?: string; baseRent?: number; lastMeterReading?: number; electricityRate?: number; securityDeposit?: number; securityCollectedAt?: string; }

interface Props {
    entries: DailyLedgerEntry[];
    buildings: Building[];
    allUnits: Unit[];
    currentUserEmail?: string;
    /** Opens the Collections tab — the only place tenant payments are recorded. */
    onGoToCollections?: () => void;
    /** End-of-day closes (`dayCloses`). A closed day is read-only here. */
    dayCloses?: DayClose[];
    /** Admin: may reopen closed days and review cash differences. */
    canReopenDays?: boolean;
    /** Called with a date or month when an older one is picked, so the page can load it (§7.1). */
    onNeedHistory?: (dateOrMonth: string) => void;
}

// Local dates (IST for staff), not UTC — so entries made after midnight land on the right day.
const todayISO = () => localDateKey(new Date());
const currentMonthISO = () => todayISO().slice(0, 7);
const NON_CASH_MODES = ["upi", "bank", "cheque", "other"] as const;

/**
 * Daily cash book. Outflows (Labour, Material, …) are entered here with the shared ExpenseForm and mirrored
 * to Expenses. Inflows are NOT entered here: tenant payments are recorded in
 * Collections, which writes the matching inflow row to this ledger.
 */
export function DailyLedgerTab({ entries, buildings, allUnits, currentUserEmail, onGoToCollections, dayCloses = [], canReopenDays = false, onNeedHistory }: Props) {
    const [viewMode, setViewMode] = useState<"daily" | "monthly">("daily");
    const [selectedDate, setSelectedDate] = useState(todayISO());
    const [selectedMonth, setSelectedMonth] = useState(currentMonthISO());
    const [buildingFilter, setBuildingFilter] = useState("");
    const [securityOnly, setSecurityOnly] = useState(false);
    const selectDate = (date: string) => { setSelectedDate(date); onNeedHistory?.(date); };

    const [isModalOpen, setIsModalOpen] = useState(false);
    /** Starting values for the shared expense form; it is remounted for each opening. */
    const [formInitial, setFormInitial] = useState<ExpenseFormInitial>({});
    const [formKey, setFormKey] = useState(0);
    const [isSaving, setIsSaving] = useState(false);
    const submitGuard = useSubmitGuard(); // ignore a double tap on Save (§7.3)
    const { uploadFile, uploadProgress, isUploading, resetProgress } = useUploadWithProgress();

    const openModal = () => {
        // Start from the building used last time on this device (§6.3), if it still exists.
        const lastBuilding = rememberedBuilding();
        setFormInitial({ category: "Labour", date: todayISO(), buildingId: buildings.some(b => b.id === lastBuilding) ? lastBuilding : "" });
        setFormKey(k => k + 1);
        resetProgress();
        setIsModalOpen(true);
    };

    // An outflow in the Daily Ledger is the same thing as an Expense: both
    // documents come from `buildExpenseWrite` (same category label, §4.1),
    // cross-linked via `expenseId` / `dailyLedgerId` so soft-delete cascades,
    // and committed in ONE batch with pre-minted ids.
    const handleSubmit = (v: ExpenseFormValues) => submitGuard(async () => {
        if (!v.amount || v.amount <= 0) { toast.error("Enter a valid amount."); return; }
        const date = v.date || todayISO();
        if (isDayClosed(dayCloses, date)) { toast.error("That day is closed. Ask the admin to reopen it, or pick another date."); return; }
        setIsSaving(true);
        try {
            // Upload receipt image first (if any). Fail-safe: entry still saves without it if upload fails.
            let receiptUrl = "";
            if (v.receipt) {
                try {
                    receiptUrl = await uploadFile(`daily_ledger_receipts/${Date.now()}_${v.receipt.name}`, v.receipt);
                } catch (upErr) {
                    console.warn("Receipt upload failed, saving entry without it", upErr);
                }
            }

            const bldg = buildings.find(b => b.id === v.buildingId);
            const ledgerRef = doc(collection(db, COL.dailyLedger));
            const expenseRef = doc(collection(db, COL.expenses));
            const { expense, ledger } = buildExpenseWrite({
                expenseId: expenseRef.id,
                ledgerId: ledgerRef.id,
                amount: v.amount,
                category: v.category,
                description: v.description,
                date,
                buildingId: v.buildingId,
                buildingName: bldg?.name || "General",
                receiptUrl,
                ...v.details,
                createdBy: currentUserEmail || "",
                now: new Date().toISOString(),
                source: "dailyLedger",
            });
            const batch = writeBatch(db);
            batch.set(ledgerRef, ledger);
            batch.set(expenseRef, expense);
            const outcome = await commitOrQueue(batch.commit());

            setIsModalOpen(false);
            toast.success(savedMessage(outcome, "Outflow saved (also in Expenses)."));
            trackAction("expense_added");
        } catch (err) {
            console.error(err);
            toast.error("Failed to save entry.");
        } finally {
            setIsSaving(false);
        }
    });

    const handleDelete = async (entry: DailyLedgerEntry) => {
        const reason = await askReason({ title: `Delete ${entry.direction} entry of ₹${Number(entry.amount).toLocaleString("en-IN")}?`, message: entry.description || entry.category });
        if (!reason) return; // cancelled
        try {
            // The row and its mirrored expense are deleted together.
            const patch = softDeletePatch(currentUserEmail || "", reason, new Date().toISOString());
            const batch = writeBatch(db);
            batch.update(doc(db, COL.dailyLedger, entry.id), patch);
            if (entry.expenseId) batch.update(doc(db, COL.expenses, entry.expenseId), patch);
            toast.success(savedMessage(await commitOrQueue(batch.commit()), "Entry deleted."));
        }
        catch (err) { console.error(err); toast.error("Failed to delete."); }
    };

    // Give a mode to an older inflow saved without one, so the day can be closed.
    const handleSetMode = async (entry: DailyLedgerEntry, paymentMode: string) => {
        try {
            await commitOrQueue(updateDoc(doc(db, COL.dailyLedger, entry.id), {
                paymentMode,
                modeSetBy: currentUserEmail || "",
                modeSetAt: new Date().toISOString(),
            }));
        } catch (err) { console.error(err); toast.error("Failed to save the payment mode."); }
    };
    const isLocked = (entry: DailyLedgerEntry) => isDayClosed(dayCloses, entry.date);

    // Filtering by view mode
    const scopedEntries = useMemo(() => {
        return entries.filter(e => {
            if (buildingFilter && e.buildingId !== buildingFilter) return false;
            if (viewMode === "daily") return e.date === selectedDate;
            return (e.date || "").startsWith(selectedMonth);
        });
    }, [entries, viewMode, selectedDate, selectedMonth, buildingFilter]);

    // The list can be narrowed to security rows; totals above stay for the whole scope.
    const listEntries = useMemo(
        () => securityOnly ? scopedEntries.filter(e => isSecurityDepositEntry(e) || isSecurityRefundEntry(e)) : scopedEntries,
        [scopedEntries, securityOnly],
    );

    const totals = useMemo(() => {
        const inflow = scopedEntries.filter(e => e.direction === "inflow").reduce((s, e) => s + Number(e.amount || 0), 0);
        const outflow = scopedEntries.filter(e => e.direction === "outflow").reduce((s, e) => s + Number(e.amount || 0), 0);
        return { inflow, outflow, net: inflow - outflow, byMode: splitInflowByMode(scopedEntries) };
    }, [scopedEntries]);

    // Monthly grouping by day
    const groupedByDay = useMemo(() => {
        if (viewMode !== "monthly") return null;
        const map: Record<string, DailyLedgerEntry[]> = {};
        listEntries.forEach(e => {
            (map[e.date] = map[e.date] || []).push(e);
        });
        return Object.entries(map).sort(([a], [b]) => b.localeCompare(a));
    }, [listEntries, viewMode]);

    return (
        <div className="space-y-4">
            <div className="bg-white rounded-xl shadow-sm border border-teal-200 overflow-hidden">
                <div className="bg-teal-50 px-5 py-4 border-b border-teal-200 flex justify-between items-center flex-wrap gap-2">
                    <div>
                        <h2 className="text-lg font-bold text-teal-800">📓 Daily Ledger</h2>
                        <p className="text-xs text-teal-600 mt-0.5">Log outflows (labour, material). Inflows appear here when payments are recorded in Collections.</p>
                    </div>
                    <div className="flex gap-2">
                        {onGoToCollections && (
                            <button onClick={onGoToCollections} className="text-sm bg-white text-green-700 border border-green-300 px-3 py-2 rounded-lg font-bold hover:bg-green-50">💳 Collect →</button>
                        )}
                        <button onClick={openModal} className="text-sm bg-red-600 text-white px-3 py-2 rounded-lg font-bold hover:bg-red-700">− Outflow</button>
                    </div>
                </div>

                <div className="p-4 space-y-4">
                    {/* View toggle */}
                    <div className="flex gap-2">
                        <button onClick={() => setViewMode("daily")} className={`flex-1 text-xs font-bold py-2 rounded-lg transition ${viewMode === "daily" ? "bg-teal-600 text-white" : "bg-gray-100 text-gray-600 hover:bg-gray-200"}`}>📅 Daily</button>
                        <button onClick={() => setViewMode("monthly")} className={`flex-1 text-xs font-bold py-2 rounded-lg transition ${viewMode === "monthly" ? "bg-teal-600 text-white" : "bg-gray-100 text-gray-600 hover:bg-gray-200"}`}>🗓 Monthly</button>
                    </div>

                    {/* Date/Month + Building filter */}
                    <div className="grid grid-cols-2 gap-2">
                        {viewMode === "daily" ? (
                            <input type="date" value={selectedDate} onChange={(e) => selectDate(e.target.value)} className="px-3 py-2 border border-gray-300 rounded-lg text-sm" />
                        ) : (
                            <input type="month" value={selectedMonth} onChange={(e) => { setSelectedMonth(e.target.value); onNeedHistory?.(e.target.value); }} className="px-3 py-2 border border-gray-300 rounded-lg text-sm" />
                        )}
                        <select value={buildingFilter} onChange={(e) => setBuildingFilter(e.target.value)} className="px-3 py-2 border border-gray-300 rounded-lg text-sm">
                            <option value="">All Buildings</option>
                            {buildings.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                        </select>
                    </div>

                    {/* Totals */}
                    <div className="grid grid-cols-3 gap-2">
                        <div className="bg-green-50 border border-green-200 rounded-xl p-3 text-center">
                            <p className="text-[10px] font-bold text-green-600 uppercase">Inflow</p>
                            <p className="text-lg font-bold text-green-700">₹{totals.inflow.toLocaleString("en-IN")}</p>
                        </div>
                        <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-center">
                            <p className="text-[10px] font-bold text-red-600 uppercase">Outflow</p>
                            <p className="text-lg font-bold text-red-700">₹{totals.outflow.toLocaleString("en-IN")}</p>
                        </div>
                        <div className={`border rounded-xl p-3 text-center ${totals.net >= 0 ? "bg-emerald-50 border-emerald-200" : "bg-orange-50 border-orange-200"}`}>
                            <p className="text-[10px] font-bold uppercase text-gray-600">Net</p>
                            <p className={`text-lg font-bold ${totals.net >= 0 ? "text-emerald-700" : "text-orange-700"}`}>₹{totals.net.toLocaleString("en-IN")}</p>
                        </div>
                    </div>

                    {/* Inflow by payment mode — cash is what should be in hand */}
                    {totals.inflow > 0 && (
                        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] bg-gray-50 border border-gray-200 rounded-lg px-3 py-2">
                            <span className="text-gray-700">💵 Cash in hand <span className="font-bold text-green-700">₹{totals.byMode.cash.toLocaleString("en-IN")}</span></span>
                            <span className="text-gray-700">📱 UPI / Bank <span className="font-bold text-indigo-700">₹{totals.byMode.digital.toLocaleString("en-IN")}</span></span>
                            {totals.byMode.unspecified > 0 && (
                                <span className="text-gray-500">❔ Mode not recorded <span className="font-bold">₹{totals.byMode.unspecified.toLocaleString("en-IN")}</span></span>
                            )}
                        </div>
                    )}

                    <SecurityDepositedSection entries={scopedEntries} scopeLabel={viewMode === "daily" ? selectedDate : selectedMonth} />

                    <SecurityByUnit units={allUnits} buildingId={buildingFilter || undefined} />

                    {/* End-of-day close (whole day, every building) */}
                    {viewMode === "daily" && (
                        <DayClosePanel
                            date={selectedDate}
                            today={todayISO()}
                            entries={entries}
                            closes={dayCloses}
                            currentUserEmail={currentUserEmail || ""}
                            canReopen={canReopenDays}
                            onSelectDate={selectDate}
                        />
                    )}

                    {/* Entry List */}
                    <label className="flex items-center gap-2 text-xs font-bold text-gray-700 min-h-11">
                        <input type="checkbox" checked={securityOnly} onChange={(e) => setSecurityOnly(e.target.checked)} className="w-4 h-4" />
                        🔐 Show security entries only
                    </label>
                    {listEntries.length === 0 ? (
                        <p className="text-sm text-gray-500 text-center py-8">No {securityOnly ? "security " : ""}entries for this {viewMode === "daily" ? "day" : "month"}.</p>
                    ) : viewMode === "daily" ? (
                        <div className="divide-y divide-gray-100">
                            {listEntries.slice().sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || "")).map(entry => (
                                <EntryRow key={entry.id} entry={entry} onDelete={handleDelete} onSetMode={handleSetMode} locked={isLocked(entry)} />
                            ))}
                        </div>
                    ) : (
                        <div className="space-y-3">
                            {groupedByDay!.map(([date, list]) => {
                                const dayIn = list.filter(e => e.direction === "inflow").reduce((s, e) => s + Number(e.amount || 0), 0);
                                const dayOut = list.filter(e => e.direction === "outflow").reduce((s, e) => s + Number(e.amount || 0), 0);
                                return (
                                    <div key={date} className="border border-gray-200 rounded-lg overflow-hidden">
                                        <div className="bg-gray-50 px-3 py-2 flex justify-between items-center">
                                            <div>
                                                <p className="text-xs font-bold text-gray-800">{new Date(date).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" })}</p>
                                                <p className="text-[10px] text-gray-500">{list.length} entries</p>
                                            </div>
                                            <div className="flex gap-3 text-[11px]">
                                                <span className="text-green-700 font-bold">+₹{dayIn.toLocaleString("en-IN")}</span>
                                                <span className="text-red-700 font-bold">−₹{dayOut.toLocaleString("en-IN")}</span>
                                            </div>
                                        </div>
                                        <div className="divide-y divide-gray-100">
                                            {list.map(entry => <EntryRow key={entry.id} entry={entry} onDelete={handleDelete} onSetMode={handleSetMode} locked={isLocked(entry)} compact />)}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>
            </div>

            {/* Entry Modal */}
            <Modal isOpen={isModalOpen} onClose={() => setIsModalOpen(false)}>
                <h3 className="text-lg font-bold text-gray-800">➖ Outflow Entry</h3>
                <ExpenseForm
                    key={formKey}
                    initial={formInitial}
                    buildings={buildings}
                    units={allUnits}
                    onSubmit={handleSubmit}
                    onCancel={() => setIsModalOpen(false)}
                    submitLabel={isUploading ? "Uploading..." : "Save Entry"}
                    isSaving={isSaving || isUploading}
                    descriptionRequired={false}
                    descriptionPlaceholder="Optional notes"
                    // Photos only: Daily rows show the receipt as an image thumbnail.
                    receipt={{ allowPdf: false, label: "📷 Receipt / Bill Image (optional)" }}
                    footer={<UploadProgressBar progress={uploadProgress} />}
                    submitClassName="bg-red-600 hover:bg-red-700 disabled:bg-red-400"
                />
            </Modal>
        </div>
    );
}

function EntryRow({ entry, onDelete, onSetMode, locked, compact }: {
    entry: DailyLedgerEntry;
    onDelete: (e: DailyLedgerEntry) => void;
    onSetMode: (e: DailyLedgerEntry, mode: string) => void;
    /** The day is closed: no deletes or edits. */
    locked?: boolean;
    compact?: boolean;
}) {
    const isInflow = entry.direction === "inflow";
    return (
        <div className={`flex justify-between items-start gap-3 ${compact ? "px-3 py-2" : "py-3"}`}>
            <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                    <span className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded ${isInflow ? "bg-green-100 text-green-700" : "bg-red-100 text-red-700"}`}>
                        {isInflow ? "IN" : "OUT"} · {isInflow ? entry.category : normalizeExpenseCategory(entry.category)}{!isInflow && entry.paidFrom === "upi" ? " · 📱 UPI" : ""}{!isInflow && entry.paidFrom === "owner" ? " · 🏦 Owner" : ""}
                    </span>
                    {isInflow && entry.paymentMode && (
                        <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-gray-100 text-gray-600" title={entry.paymentReference || undefined}>
                            {entry.paymentMode}{entry.paymentReference ? ` · ${entry.paymentReference}` : ""}
                        </span>
                    )}
                    {isInflow && !entry.paymentMode && !locked && (
                        <select
                            aria-label="Set payment mode"
                            value=""
                            onChange={(e) => e.target.value && onSetMode(entry, e.target.value)}
                            className="text-xs font-bold border border-red-300 text-red-700 bg-red-50 rounded px-2 min-h-11"
                        >
                            <option value="">❔ Set mode…</option>
                            <option value="cash">Cash</option>
                            {NON_CASH_MODES.map(m => <option key={m} value={m}>{m.toUpperCase()}</option>)}
                        </select>
                    )}
                    {entry.unitNumber && <span className="text-[10px] font-medium text-gray-500">{entry.buildingName} / {entry.unitNumber}</span>}
                    {!entry.unitNumber && entry.buildingName && <span className="text-[10px] font-medium text-gray-500">{entry.buildingName}</span>}
                </div>
                {entry.description && <p className="text-xs text-gray-700 mt-1 line-clamp-2">{entry.description}</p>}
                <div className="text-[10px] text-gray-400 mt-0.5 flex gap-2 flex-wrap">
                    {entry.tenantName && <span>👤 {entry.tenantName}</span>}
                    {entry.workerName && <span>👷 {entry.workerName}{entry.hoursWorked ? ` · ${entry.hoursWorked}h` : ""}</span>}
                    {entry.vendor && <span>🏪 {entry.vendor}{entry.quantity ? ` · qty ${entry.quantity}` : ""}</span>}
                    {entry.createdBy && <span>by {entry.createdBy}</span>}
                </div>
            </div>
            <div className="text-right shrink-0 flex flex-col items-end gap-1">
                <p className={`font-bold ${isInflow ? "text-green-700" : "text-red-700"}`}>{isInflow ? "+" : "−"}₹{Number(entry.amount).toLocaleString("en-IN")}</p>
                {entry.receiptUrl && (
                    <a href={entry.receiptUrl} target="_blank" rel="noopener noreferrer" title="View receipt" className="block">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={entry.receiptUrl} alt="receipt" className="w-10 h-10 object-cover rounded border border-gray-200 hover:border-red-400" />
                    </a>
                )}
                {locked ? (
                    <span className="text-[10px] text-gray-400" title="This day is closed">🔒</span>
                ) : isInflow && entry.invoiceId ? (
                    // Owned by a Collections payment — deleting only this row would leave the invoice marked paid.
                    <span className="text-[10px] text-gray-400" title="Recorded from Collections">via Collections</span>
                ) : (
                    <button onClick={() => onDelete(entry)} className="text-xs text-gray-500 hover:text-red-600 min-h-11 min-w-11 px-2">Delete</button>
                )}
            </div>
        </div>
    );
}
