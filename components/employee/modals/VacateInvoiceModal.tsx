"use client";

import { useState } from "react";
import { collection, deleteField, doc, writeBatch } from "firebase/firestore";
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
import { buildSecuritySettlement, securityAvailable, type RefundSource } from "@/lib/securitySettlement";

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
    /** Deposit held and checklist deduction, captured before the unit was cleared. */
    securityDeposit?: number;
    securityDeduction?: number;
    buildingId?: string;
}

interface Props {
    vacated: VacatedUnit | null;
    invoices: Invoice[];
    settledBy?: string;
    onClose: () => void;
}

/** Shown after a unit is vacated: the final bill, pro-rated to the move-out day. */
export function VacateInvoiceModal({ vacated, invoices, settledBy, onClose }: Props) {
    return (
        <Modal isOpen={!!vacated} onClose={onClose} className="max-w-md">
            {vacated && <VacateForm key={vacated.id} vacated={vacated} invoices={invoices} settledBy={settledBy} onClose={onClose} />}
        </Modal>
    );
}

const inputCls = "w-full mt-1 px-3 py-2 border border-gray-300 rounded-lg text-sm";

function VacateForm({ vacated, invoices, settledBy, onClose }: Props & { vacated: VacatedUnit }) {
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
    const [adjustStr, setAdjustStr] = useState("");
    const [refundStr, setRefundStr] = useState("");
    const [refundFrom, setRefundFrom] = useState<RefundSource>("cash");
    const available = securityAvailable(vacated.securityDeposit || 0, vacated.securityDeduction || 0);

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
    const priorPaid = target ? Number(target.amountPaid) || 0 : 0;
    const finalTotal = target ? applyVacateAmounts(target, amounts).totalAmount : amounts.rent + amounts.electricity;
    const outstanding = Math.max(0, finalTotal - priorPaid);
    const settlement = available > 0
        ? buildSecuritySettlement({
            unit: { id: vacated.id, unitNumber: vacated.unitNumber, buildingId: vacated.buildingId, tenantEmail: vacated.tenantEmail, tenantName: vacated.tenantName },
            invoice: { id: target?.id || "new", totalAmount: finalTotal, amountPaid: priorPaid, billingPeriod: target?.billingPeriod },
            deposit: vacated.securityDeposit || 0, deduction: vacated.securityDeduction || 0,
            adjust: Number(adjustStr) || 0, refund: Number(refundStr) || 0, refundFrom,
            settledBy: settledBy || "employee", now: new Date().toISOString(),
        })
        : null;
    const errors = [
        ...(plan.readingError ? [plan.readingError] : []),
        ...vacateAmountErrors(amounts),
        ...(update?.kind === "blocked" ? [update.reason] : []),
        ...(settlement?.errors ?? []),
    ];
    const applyAdjust = (v: string) => {
        const adj = Math.min(Math.max(0, Number(v) || 0), available, outstanding);
        setAdjustStr(v === "" ? "" : String(adj));
        setRefundStr(String(Math.max(0, available - adj)));
    };
    const readingValue = finalReading.trim() === "" ? null : Number(finalReading);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (errors.length > 0) return;
        setIsSaving(true);
        try {
            const record = finalBillRecord(plan, moveOutDate, readingValue);
            const batch = writeBatch(db);
            const sec = settlement && (settlement.ledgerRow || settlement.refundRow) ? settlement : null;
            const invoiceId = target ? target.id : "";
            let message = "";
            let createdId = "";
            if (target && update?.kind === "update") {
                const { patch, clearPaidAt } = update;
                const secPatch = sec?.invoicePatch;
                batch.update(doc(db, COL.invoices, target.id), {
                    ...patch, finalBill: record, moveOutDate,
                    ...(clearPaidAt && !secPatch?.paidAt ? { paidAt: deleteField() } : {}),
                    ...(secPatch ?? {}),
                    ...(sec ? { securitySettlement: sec.record } : {}),
                });
                if (sec?.ledgerRow) batch.set(doc(collection(db, COL.ledger)), { ...sec.ledgerRow, invoiceId });
                message = `Invoice updated: ₹${patch.totalAmount.toLocaleString("en-IN")} for ${vacated.unitNumber}${patch.status === "paid" ? " (already fully paid)" : ""}.`;
            } else if (!target) {
                const inv = buildVacateInvoice({ unitId: vacated.id, unitNumber: vacated.unitNumber, tenantEmail: vacated.tenantEmail, amounts, finalBill: record });
                batch.set(doc(db, COL.invoices, inv.invoiceId), {
                    ...inv.fields,
                    ...(sec?.invoicePatch ?? {}),
                    ...(sec ? { securitySettlement: sec.record } : {}),
                });
                if (sec?.ledgerRow) batch.set(doc(collection(db, COL.ledger)), { ...sec.ledgerRow, invoiceId: inv.invoiceId });
                createdId = inv.invoiceId;
                message = `Final invoice ₹${(amounts.rent + amounts.electricity).toLocaleString("en-IN")} created for ${vacated.unitNumber}.`;
            } else {
                return;
            }
            if (sec?.refundRow) batch.set(doc(collection(db, COL.dailyLedger)), sec.refundRow);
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

    const total = finalTotal;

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
                <p>🏠 Rent: {plan.rentDays > 0 ? `${plan.rentDays} day${plan.rentDays === 1 ? "" : "s"} = ₹${plan.rentDue.toLocaleString("en-IN")}` : "no days to charge"}</p>
                <p>⚡ Electricity: {readingValue === null ? "enter the final reading" : plan.readingError ? "—" : `${plan.units} units × ₹${plan.electricityRate} = ₹${plan.electricity.toLocaleString("en-IN")}`}</p>
                <p className="text-indigo-700">{plan.note}</p>
            </div>

            <div>
                <label htmlFor="vacate-target" className="block text-sm font-medium text-gray-700 mb-1">Invoice</label>
                <select id="vacate-target" value={targetId} onChange={e => { setTargetId(e.target.value); recalc({ target: e.target.value }); }} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm">
                    {open.map(i => <option key={i.id} value={i.id}>Update: {i.billingPeriod} (₹{i.totalAmount.toLocaleString("en-IN")}{i.amountPaid ? `, ₹${i.amountPaid.toLocaleString("en-IN")} paid` : ""})</option>)}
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
            {available > 0 && (
                <div className="border border-green-200 bg-green-50 rounded-lg p-3 space-y-2" data-testid="security-settlement">
                    <p className="text-xs font-bold text-green-900">
                        💰 Security deposit: ₹{Number(vacated.securityDeposit || 0).toLocaleString("en-IN")}
                        {Number(vacated.securityDeduction) > 0 && ` − ₹${Number(vacated.securityDeduction).toLocaleString("en-IN")} deduction`} = ₹{available.toLocaleString("en-IN")} to settle
                    </p>
                    <div className="grid grid-cols-2 gap-3">
                        <label className="text-xs text-gray-600">Adjust in this invoice (₹)
                            <input type="number" min="0" value={adjustStr} placeholder="0" onChange={e => applyAdjust(e.target.value)} className={inputCls} />
                        </label>
                        <label className="text-xs text-gray-600">Refund to tenant (₹)
                            <input type="number" min="0" value={refundStr} placeholder="0" onChange={e => setRefundStr(e.target.value)} className={inputCls} />
                        </label>
                    </div>
                    <div className="flex gap-2">
                        <button type="button" onClick={() => applyAdjust(String(Math.min(available, outstanding)))} className="text-[11px] font-bold px-2 py-1 rounded border border-green-300 text-green-800 bg-white">Adjust as much as possible, refund rest</button>
                    </div>
                    {Number(refundStr) > 0 && (
                        <label className="text-xs text-gray-600 block">Refund paid from
                            <select value={refundFrom} onChange={e => setRefundFrom(e.target.value as RefundSource)} className={inputCls}>
                                <option value="cash">Cash</option>
                                <option value="upi">UPI</option>
                                <option value="owner">Owner</option>
                            </select>
                        </label>
                    )}
                    {settlement && settlement.errors.length === 0 && settlement.retained > 0 && <p className="text-[11px] text-amber-700">₹{settlement.retained.toLocaleString("en-IN")} will not be adjusted or refunded.</p>}
                </div>
            )}
            {errors.length > 0 && <p className="text-xs text-red-600">{errors[0]}</p>}
            <div className="flex items-center justify-between gap-3">
                <p className="font-bold text-gray-900">Total ₹{total.toLocaleString("en-IN")}</p>
                <div className="flex gap-2">
                    <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-gray-600">Skip</button>
                    <button type="submit" disabled={isSaving || errors.length > 0} className="px-4 py-2 text-sm font-bold bg-indigo-600 text-white rounded-lg disabled:opacity-50">{isSaving ? "Saving…" : target ? "Update invoice" : "Create invoice"}</button>
                </div>
            </div>
        </form>
    );
}
