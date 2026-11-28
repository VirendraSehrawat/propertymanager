"use client";

import { useState } from "react";
import { deleteField, doc, writeBatch } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { COL } from "@/lib/collections";
import { Modal, toast } from "@/components/ui";
import type { Invoice } from "@/types";
import {
    applyVacateAmounts, buildVacateInvoice, finalBillPlan, finalBillRecord, finalBillSuggestion,
    vacateAmountErrors, vacateCandidates, vacateUpdate,
} from "@/lib/vacateInvoice";
import { localDateKey } from "@/lib/payments";
import { notifyInvoiceCreated } from "@/lib/notify";

export interface VacatedUnit {
    id: string;
    unitNumber: string;
    tenantEmail: string;
    tenantName: string;
    baseRent: number;
    /** Billing details captured before the unit was cleared (§3.8). */
    paymentDay?: number;
    moveInDate?: string;
    lastMeterReading?: number;
    /** ₹ per unit: the unit's own rate, else the default. */
    electricityRate?: number;
}

interface Props {
    vacated: VacatedUnit | null;
    invoices: Invoice[];
    onClose: () => void;
}

/** Shown after a unit is vacated: the final bill, pro-rated to the move-out day. */
export function VacateInvoiceModal({ vacated, invoices, onClose }: Props) {
    return (
        <Modal isOpen={!!vacated} onClose={onClose} className="max-w-md">
            {vacated && <VacateForm key={vacated.id} vacated={vacated} invoices={invoices} onClose={onClose} />}
        </Modal>
    );
}

const inputCls = "w-full mt-1 px-3 py-2 border border-gray-300 rounded-lg text-sm";

function VacateForm({ vacated, invoices, onClose }: Props & { vacated: VacatedUnit }) {
    const open = vacateCandidates(invoices, vacated);
    const email = (vacated.tenantEmail || "").toLowerCase();
    const tenantInvoices = invoices.filter(i => i.unitId === vacated.id && (!email || !i.tenantEmail || i.tenantEmail.toLowerCase() === email));

    const [moveOutDate, setMoveOutDate] = useState(() => localDateKey(new Date()));
    const [finalReading, setFinalReading] = useState("");
    const planFor = (date: string, reading: string) => finalBillPlan({
        baseRent: vacated.baseRent,
        paymentDay: vacated.paymentDay,
        moveInDate: vacated.moveInDate,
        lastMeterReading: vacated.lastMeterReading,
        electricityRate: Number(vacated.electricityRate) || 0,
        moveOutDate: date,
        finalReading: reading.trim() === "" ? null : Number(reading),
        invoices: tenantInvoices,
    });
    const plan = planFor(moveOutDate, finalReading);

    const [targetId, setTargetId] = useState(() => (open.some(i => i.id === plan.target) ? plan.target : "new"));
    const initial = finalBillSuggestion(plan, targetId, open);
    const [rent, setRent] = useState(String(initial.rent));
    const [elec, setElec] = useState(String(initial.electricity));
    const [isSaving, setIsSaving] = useState(false);

    // Changing the date, reading or invoice recalculates the suggested amounts.
    // A new date can fall in another rent cycle, so it also re-picks the invoice.
    const recalc = (next: { date?: string; reading?: string; target?: string }) => {
        const p = planFor(next.date ?? moveOutDate, next.reading ?? finalReading);
        let nextTarget = next.target ?? targetId;
        if (next.date !== undefined) {
            nextTarget = open.some(i => i.id === p.target) ? p.target : "new";
            setTargetId(nextTarget);
        }
        const s = finalBillSuggestion(p, nextTarget, open);
        setRent(String(s.rent));
        setElec(String(s.electricity));
    };

    const target = open.find(i => i.id === targetId);
    const amounts = { rent: Number(rent), electricity: Number(elec) };
    const update = target ? vacateUpdate(target, amounts) : null;
    const errors = [
        ...(plan.readingError ? [plan.readingError] : []),
        ...vacateAmountErrors(amounts),
        ...(update?.kind === "blocked" ? [update.reason] : []),
    ];
    const readingValue = finalReading.trim() === "" ? null : Number(finalReading);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (errors.length > 0) return;
        setIsSaving(true);
        try {
            const record = finalBillRecord(plan, moveOutDate, readingValue);
            const batch = writeBatch(db);
            let message = "";
            let createdId = "";
            if (target && update?.kind === "update") {
                const { patch, clearPaidAt } = update;
                batch.update(doc(db, COL.invoices, target.id), { ...patch, finalBill: record, moveOutDate, ...(clearPaidAt ? { paidAt: deleteField() } : {}) });
                message = `Invoice updated: ₹${patch.totalAmount.toLocaleString()} for ${vacated.unitNumber}${patch.status === "paid" ? " (already fully paid)" : ""}.`;
            } else if (!target) {
                const inv = buildVacateInvoice({ unitId: vacated.id, unitNumber: vacated.unitNumber, tenantEmail: vacated.tenantEmail, amounts, finalBill: record });
                batch.set(doc(db, COL.invoices, inv.invoiceId), inv.fields);
                createdId = inv.invoiceId;
                message = `Final invoice ₹${(amounts.rent + amounts.electricity).toLocaleString()} created for ${vacated.unitNumber}.`;
            } else {
                return;
            }
            // The next tenant's first meter bill starts from the final reading.
            if (record.finalReading !== undefined) batch.update(doc(db, COL.units, vacated.id), { lastMeterReading: record.finalReading });
            await batch.commit();
            if (createdId) notifyInvoiceCreated(createdId);
            toast.success(message);
            onClose();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : String(err));
        } finally {
            setIsSaving(false);
        }
    };

    const total = target ? applyVacateAmounts(target, amounts).totalAmount : amounts.rent + amounts.electricity;

    return (
        <form onSubmit={handleSubmit} className="space-y-4">
            <h3 className="text-lg font-bold text-gray-900">Final bill — {vacated.unitNumber}</h3>
            <p className="text-xs text-gray-500">{vacated.tenantName || vacated.tenantEmail} has vacated. Rent is pro-rated to the move-out day; electricity runs to the final reading.</p>

            <div className="grid grid-cols-2 gap-3">
                <label className="text-xs text-gray-600">Move-out date
                    <input type="date" value={moveOutDate} onChange={e => { setMoveOutDate(e.target.value); recalc({ date: e.target.value }); }} className={inputCls} />
                </label>
                <label className="text-xs text-gray-600">Final meter reading
                    <input type="number" inputMode="decimal" min="0" value={finalReading} placeholder={`Last: ${plan.previousReading}`} onChange={e => { setFinalReading(e.target.value); recalc({ reading: e.target.value }); }} className={inputCls} />
                </label>
            </div>

            <div className="bg-indigo-50 border border-indigo-200 rounded-lg p-3 text-xs text-indigo-900 space-y-1" data-testid="final-bill-summary">
                <p>🏠 Rent: {plan.rentDays > 0 ? `${plan.rentDays} day${plan.rentDays === 1 ? "" : "s"} = ₹${plan.rentDue.toLocaleString()}` : "no days to charge"}</p>
                <p>⚡ Electricity: {readingValue === null ? "enter the final reading" : plan.readingError ? "—" : `${plan.units} units × ₹${plan.electricityRate} = ₹${plan.electricity.toLocaleString()}`}</p>
                <p className="text-indigo-700">{plan.note}</p>
            </div>

            <div>
                <label htmlFor="vacate-target" className="block text-sm font-medium text-gray-700 mb-1">Invoice</label>
                <select id="vacate-target" value={targetId} onChange={e => { setTargetId(e.target.value); recalc({ target: e.target.value }); }} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm">
                    {open.map(i => <option key={i.id} value={i.id}>Update: {i.billingPeriod} (₹{i.totalAmount.toLocaleString()}{i.amountPaid ? `, ₹${i.amountPaid.toLocaleString()} paid` : ""})</option>)}
                    <option value="new">Create new final invoice</option>
                </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
                <label className="text-xs text-gray-600">Rent (₹)
                    <input type="number" min="0" value={rent} onChange={e => setRent(e.target.value)} className={inputCls} />
                </label>
                <label className="text-xs text-gray-600">Electricity bill (₹)
                    <input type="number" min="0" value={elec} onChange={e => setElec(e.target.value)} className={inputCls} />
                </label>
            </div>
            {errors.length > 0 && <p className="text-xs text-red-600">{errors[0]}</p>}
            <div className="flex items-center justify-between gap-3">
                <p className="font-bold text-gray-900">Total ₹{total.toLocaleString()}</p>
                <div className="flex gap-2">
                    <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-gray-600">Skip</button>
                    <button type="submit" disabled={isSaving || errors.length > 0} className="px-4 py-2 text-sm font-bold bg-indigo-600 text-white rounded-lg disabled:opacity-50">{isSaving ? "Saving…" : target ? "Update invoice" : "Create invoice"}</button>
                </div>
            </div>
        </form>
    );
}
