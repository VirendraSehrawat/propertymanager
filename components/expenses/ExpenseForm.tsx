"use client";

import { useId, useState } from "react";
import { ReceiptPicker } from "@/components/ui";
import { EXPENSE_CATEGORIES, categoryEmoji, categoryFields, normalizeExpenseCategory } from "@/lib/expenses";
import { PAID_FROM_OPTIONS, normalizePaidFrom, type ExpenseDetails, type PaidFrom } from "@/lib/expenseWrite";
import { rememberBuilding } from "@/lib/prefs";

/** What the form hands back on submit. Strings are as typed; numbers are parsed. */
export interface ExpenseFormValues {
    amount: number;
    category: string;
    date: string;
    buildingId: string;
    description: string;
    receipt: File | null;
    details: Omit<ExpenseDetails, "tenantName"> & { tenantName?: string };
}

export interface ExpenseFormInitial {
    amount?: number | string;
    category?: string;
    date?: string;
    buildingId?: string;
    unitId?: string;
    description?: string;
    workerName?: string;
    hoursWorked?: number | string;
    quantity?: number | string;
    vendor?: string;
    paidFrom?: string;
}

interface FormUnit { id: string; unitNumber: string; buildingId?: string; tenantName?: string }

interface ExpenseFormProps {
    /** Starting values; remount the form (change its `key`) to load another expense. */
    initial?: ExpenseFormInitial;
    buildings: { id: string; name: string }[];
    /** Units to pick from once a building is chosen. Omit to hide the unit field. */
    units?: FormUnit[];
    onSubmit: (values: ExpenseFormValues) => void;
    onCancel: () => void;
    submitLabel: string;
    isSaving?: boolean;
    /** The Daily form allows an empty description; Expenses and Admin require one. */
    descriptionRequired?: boolean;
    /** Receipt picker; `false` hides it. */
    receipt?: { allowPdf: boolean; currentUrl?: string; label?: string } | false;
    /** Rendered under the receipt (e.g. an upload progress bar). */
    footer?: React.ReactNode;
    amountPlaceholder?: string;
    descriptionPlaceholder?: string;
    submitClassName?: string;
}

const input = "w-full px-3 py-2 border border-gray-300 rounded-md text-sm";
const labelCls = "block text-xs font-bold text-gray-500 uppercase mb-1";

/**
 * The one expense form (§4.1 of `docs/EMPLOYEE_WORKFLOW_IMPROVEMENTS.md`),
 * used by Daily ➖ Outflow, Expenses (add / edit) and Admin. One category list
 * (`EXPENSE_CATEGORIES`, including Labour and Material); worker / hours appear
 * for Labour, quantity for Material, vendor ("paid to") for everything else;
 * the unit picker appears once a building is chosen.
 */
export function ExpenseForm({
    initial = {}, buildings, units, onSubmit, onCancel, submitLabel, isSaving = false,
    descriptionRequired = true, receipt = { allowPdf: true }, footer,
    amountPlaceholder = "e.g. 500", descriptionPlaceholder = "What was the expense for?",
    submitClassName = "bg-amber-600 hover:bg-amber-700 disabled:bg-amber-400",
}: ExpenseFormProps) {
    const id = useId();
    const [amount, setAmount] = useState(initial.amount !== undefined ? String(initial.amount) : "");
    // Old spellings ("labour", "common area") open as their label, so saving fixes them.
    const [category, setCategory] = useState(normalizeExpenseCategory(initial.category || "Maintenance"));
    const [date, setDate] = useState(initial.date || "");
    const [buildingId, setBuildingId] = useState(initial.buildingId || "");
    const [unitId, setUnitId] = useState(initial.unitId || "");
    const [description, setDescription] = useState(initial.description || "");
    const [workerName, setWorkerName] = useState(initial.workerName || "");
    const [hoursWorked, setHoursWorked] = useState(initial.hoursWorked ? String(initial.hoursWorked) : "");
    const [quantity, setQuantity] = useState(initial.quantity ? String(initial.quantity) : "");
    const [vendor, setVendor] = useState(initial.vendor || "");
    const [paidFrom, setPaidFrom] = useState<PaidFrom>(normalizePaidFrom(initial.paidFrom));
    const [receiptFile, setReceiptFile] = useState<File | null>(null);

    const fields = categoryFields(category);
    const buildingUnits = (units || []).filter(u => u.buildingId === buildingId);
    const known = EXPENSE_CATEGORIES.some(c => c.value === category);

    const submit = (e: React.FormEvent) => {
        e.preventDefault();
        const unit = buildingUnits.find(u => u.id === unitId);
        onSubmit({
            amount: Number(amount),
            category,
            date,
            buildingId,
            description,
            receipt: receiptFile,
            details: {
                ...(unit ? { unitId: unit.id, unitNumber: unit.unitNumber, tenantName: unit.tenantName || "" } : { unitId: "", unitNumber: "" }),
                // Only the fields shown for this category are kept.
                workerName: fields.worker ? workerName : "",
                hoursWorked: fields.worker && hoursWorked ? Number(hoursWorked) : 0,
                quantity: fields.quantity && quantity ? Number(quantity) : 0,
                vendor: fields.vendor ? vendor : "",
                paidFrom,
            },
        });
    };

    return (
        <form onSubmit={submit} className="space-y-3 mt-3">
            <div className="grid grid-cols-2 gap-3">
                <div>
                    <label htmlFor={`${id}-amount`} className={labelCls}>Amount (₹) *</label>
                    <input id={`${id}-amount`} type="number" inputMode="decimal" required min="1" value={amount} onChange={(e) => setAmount(e.target.value)} className={input} placeholder={amountPlaceholder} />
                </div>
                <div>
                    <label htmlFor={`${id}-date`} className={labelCls}>Date</label>
                    <input id={`${id}-date`} type="date" value={date} onChange={(e) => setDate(e.target.value)} className={input} />
                </div>
            </div>

            <div>
                <label htmlFor={`${id}-category`} className={labelCls}>Category</label>
                <select id={`${id}-category`} value={category} onChange={(e) => setCategory(e.target.value)} className={input}>
                    {EXPENSE_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.emoji} {c.value}</option>)}
                    {/* A category no longer in the list (typed by hand long ago) stays selectable while editing. */}
                    {!known && <option value={category}>{categoryEmoji(category)} {category}</option>}
                </select>
            </div>

            <div>
                <label htmlFor={`${id}-paid`} className={labelCls}>Paid from</label>
                <select id={`${id}-paid`} value={paidFrom} onChange={(e) => setPaidFrom(normalizePaidFrom(e.target.value))} className={input}>
                    {PAID_FROM_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
                {paidFrom !== "cash" && <p className="text-[11px] text-gray-500 mt-0.5">Not taken from the cash in hand when the day is closed.</p>}
            </div>

            <div>
                <label htmlFor={`${id}-building`} className={labelCls}>Building</label>
                <select id={`${id}-building`} value={buildingId} onChange={(e) => { setBuildingId(e.target.value); setUnitId(""); rememberBuilding(e.target.value); }} className={input}>
                    <option value="">General (All Buildings)</option>
                    {buildings.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
            </div>

            {units && buildingId && (
                <div>
                    <label htmlFor={`${id}-unit`} className={labelCls}>Apartment / Unit</label>
                    <select id={`${id}-unit`} value={unitId} onChange={(e) => setUnitId(e.target.value)} className={input}>
                        <option value="">(No specific unit)</option>
                        {buildingUnits.map((u) => <option key={u.id} value={u.id}>{u.unitNumber}{u.tenantName ? ` — ${u.tenantName}` : ""}</option>)}
                    </select>
                </div>
            )}

            {fields.worker && (
                <div className="grid grid-cols-2 gap-3">
                    <div>
                        <label htmlFor={`${id}-worker`} className={labelCls}>Worker name</label>
                        <input id={`${id}-worker`} type="text" value={workerName} onChange={(e) => setWorkerName(e.target.value)} className={input} placeholder="e.g. Ramesh" />
                    </div>
                    <div>
                        <label htmlFor={`${id}-hours`} className={labelCls}>Hours</label>
                        <input id={`${id}-hours`} type="number" inputMode="decimal" min="0" step="0.5" value={hoursWorked} onChange={(e) => setHoursWorked(e.target.value)} className={input} />
                    </div>
                </div>
            )}

            {(fields.quantity || fields.vendor) && (
                <div className={fields.quantity ? "grid grid-cols-2 gap-3" : ""}>
                    {fields.quantity && (
                        <div>
                            <label htmlFor={`${id}-qty`} className={labelCls}>Qty</label>
                            <input id={`${id}-qty`} type="number" inputMode="decimal" min="0" value={quantity} onChange={(e) => setQuantity(e.target.value)} className={input} />
                        </div>
                    )}
                    <div>
                        <label htmlFor={`${id}-vendor`} className={labelCls}>{fields.quantity ? "Vendor" : "Paid to / vendor"}</label>
                        <input id={`${id}-vendor`} type="text" value={vendor} onChange={(e) => setVendor(e.target.value)} className={input} placeholder="e.g. Local hardware" />
                    </div>
                </div>
            )}

            <div>
                <label htmlFor={`${id}-desc`} className={labelCls}>Description{descriptionRequired ? " *" : ""}</label>
                <textarea id={`${id}-desc`} required={descriptionRequired} value={description} onChange={(e) => setDescription(e.target.value)} rows={2} className={input} placeholder={descriptionPlaceholder} />
            </div>

            {receipt && (
                <ReceiptPicker file={receiptFile} onChange={setReceiptFile} allowPdf={receipt.allowPdf} currentUrl={receipt.currentUrl} label={receipt.label} />
            )}
            {footer}

            <div className="flex gap-2 pt-2 sticky bottom-0 bg-white pb-1">
                <button type="button" onClick={onCancel} className="flex-1 py-2 border border-gray-300 rounded-md text-sm text-gray-600">Cancel</button>
                <button type="submit" disabled={isSaving} className={`flex-1 py-2 text-white rounded-md text-sm font-medium ${submitClassName}`}>{isSaving ? "Saving..." : submitLabel}</button>
            </div>
        </form>
    );
}
