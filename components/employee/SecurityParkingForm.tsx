"use client";

import { trackAction } from "@/lib/useUsageTracking";
import { useState } from "react";
import { arrayUnion, collection, doc, writeBatch } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { COL } from "@/lib/collections";
import { toast } from "@/components/ui";
import type { PaymentMode } from "@/lib/payments";
import { buildParkingCollection, buildSecurityCollection, monthLabel, type SecurityParkingUnit } from "@/lib/securityParking";

interface Props {
    unit: SecurityParkingUnit;
    collectedBy: string;
    /** Called after a successful save with the unit fields that changed, so the profile updates. */
    onSaved: (fields: Partial<SecurityParkingUnit>) => void;
}

const MODES = ["cash", "upi", "bank", "cheque", "other"] as const satisfies readonly PaymentMode[];
const inputClass = "w-full px-3 py-2 border border-gray-300 rounded-md text-sm";

function thisMonth(): string {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/**
 * 💰 Collect security & parking in the tenant profile. Security is taken once
 * per tenancy; parking is optional and collected month by month. Each
 * collection writes a Daily Ledger inflow and updates the unit in one batch.
 */
export function SecurityParkingForm({ unit, collectedBy, onSaved }: Props) {
    const [kind, setKind] = useState<"security" | "parking" | null>(null);
    const [amount, setAmount] = useState("");
    const [month, setMonth] = useState(thisMonth());
    const [mode, setMode] = useState<PaymentMode>("cash");
    const [reference, setReference] = useState("");
    const [note, setNote] = useState("");
    const [isSaving, setIsSaving] = useState(false);

    const securityDone = !!unit.securityCollectedAt;
    const open = (k: "security" | "parking") => {
        setKind(k);
        setAmount(k === "security" ? (unit.securityDeposit ? String(unit.securityDeposit) : "") : (unit.parkingCharge ? String(unit.parkingCharge) : ""));
        setReference(""); setNote("");
    };

    const plan = kind
        ? (kind === "security" ? buildSecurityCollection : buildParkingCollection)(unit, { amount, mode, reference, note, collectedBy, now: new Date().toISOString(), month })
        : null;

    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!kind || !plan || plan.errors.length > 0 || isSaving) return;
        setIsSaving(true);
        try {
            const batch = writeBatch(db);
            batch.update(doc(db, "units", unit.id), plan.parkingMonth ? { ...plan.unitPatch, parkingPaidMonths: arrayUnion(plan.parkingMonth) } : plan.unitPatch);
            batch.set(doc(collection(db, COL.dailyLedger)), plan.ledgerRow);
            await batch.commit();
            onSaved(plan.parkingMonth
                ? { ...plan.unitPatch, parkingPaidMonths: [...(unit.parkingPaidMonths || []), plan.parkingMonth] }
                : plan.unitPatch);
            toast.success(kind === "security" ? "Security deposit collected." : `Parking for ${monthLabel(month)} collected.`);
            trackAction(kind === "security" ? "security_collected" : "parking_collected");
            setKind(null);
        } catch (err) {
            console.error(err);
            toast.error("Failed to record the payment.");
        } finally {
            setIsSaving(false);
        }
    };

    const paid = [...(unit.parkingPaidMonths || [])].sort();

    return (
        <div className="border-t border-gray-200 pt-4 mb-4 space-y-3">
            <h3 className="text-sm font-bold text-gray-800">💰 Security & Parking</h3>
            <div className="text-xs text-gray-600 space-y-1">
                <p>
                    <span className="font-semibold">Security:</span>{" "}
                    {securityDone
                        ? `₹${Number(unit.securityDeposit || 0).toLocaleString("en-IN")} collected on ${new Date(unit.securityCollectedAt!).toLocaleDateString("en-IN")}`
                        : unit.securityDeposit ? `₹${Number(unit.securityDeposit).toLocaleString("en-IN")} noted, not yet collected here` : "Not collected"}
                </p>
                <p>
                    <span className="font-semibold">Parking:</span>{" "}
                    {unit.parkingCharge ? `₹${Number(unit.parkingCharge).toLocaleString("en-IN")}/month` : "Not using parking"}
                    {paid.length > 0 && ` · Paid: ${paid.slice(-3).map(monthLabel).join(", ")}`}
                </p>
            </div>
            {!kind && (
                <div className="grid grid-cols-2 gap-2">
                    <button type="button" disabled={securityDone} onClick={() => open("security")} className="min-h-11 bg-green-600 text-white rounded-lg text-sm font-bold hover:bg-green-700 disabled:bg-gray-200 disabled:text-gray-500">
                        {securityDone ? "Security collected" : "Collect security"}
                    </button>
                    <button type="button" onClick={() => open("parking")} className="min-h-11 bg-blue-600 text-white rounded-lg text-sm font-bold hover:bg-blue-700">
                        Collect parking
                    </button>
                </div>
            )}
            {kind && (
                <form onSubmit={submit} className="space-y-3 bg-gray-50 border border-gray-200 rounded-lg p-3">
                    <p className="text-xs font-bold text-gray-700">{kind === "security" ? "Collect security deposit (one-time)" : "Collect parking charge"}</p>
                    <div className={kind === "parking" ? "grid grid-cols-2 gap-3" : ""}>
                        <div>
                            <label htmlFor="sp-amount" className="block text-[11px] font-bold text-gray-500 uppercase mb-1">Amount (₹)</label>
                            <input id="sp-amount" type="number" inputMode="decimal" min="0" value={amount} onChange={(e) => setAmount(e.target.value)} className={inputClass} />
                        </div>
                        {kind === "parking" && (
                            <div>
                                <label htmlFor="sp-month" className="block text-[11px] font-bold text-gray-500 uppercase mb-1">For month</label>
                                <input id="sp-month" type="month" value={month} onChange={(e) => setMonth(e.target.value)} className={inputClass} />
                            </div>
                        )}
                    </div>
                    <div className="grid grid-cols-5 gap-1">
                        {MODES.map((m) => (
                            <button key={m} type="button" onClick={() => setMode(m)} className={`px-1 py-2 rounded-md text-[11px] font-bold border ${mode === m ? "bg-green-600 text-white border-green-700" : "bg-white text-gray-600 border-gray-300"}`}>{m.toUpperCase()}</button>
                        ))}
                    </div>
                    {mode !== "cash" && <input type="text" aria-label="Reference" value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Reference / transaction id" className={inputClass} />}
                    <input type="text" aria-label="Note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional)" className={inputClass} />
                    {amount !== "" && plan && plan.errors.length > 0 && <ul className="text-[11px] text-red-600 list-disc pl-4">{plan.errors.map(m => <li key={m}>{m}</li>)}</ul>}
                    <div className="flex gap-2">
                        <button type="button" onClick={() => setKind(null)} disabled={isSaving} className="flex-1 min-h-11 text-gray-600 border border-gray-300 rounded-lg text-sm font-bold">Cancel</button>
                        <button type="submit" disabled={isSaving || !plan || plan.errors.length > 0} className="flex-1 min-h-11 bg-indigo-600 text-white rounded-lg text-sm font-bold disabled:bg-indigo-300">{isSaving ? "Saving…" : "Record payment"}</button>
                    </div>
                </form>
            )}
        </div>
    );
}
