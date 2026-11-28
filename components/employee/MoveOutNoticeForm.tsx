"use client";

import { useState } from "react";
import { deleteField, doc, updateDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { toast } from "@/components/ui";
import { noticePatch } from "@/lib/moveOuts";

interface MoveOutNoticeFormProps {
    unit: { id: string; moveInDate?: string; plannedMoveOut?: string; noticeRecordedAt?: string; noticeRecordedBy?: string };
    currentUserEmail: string;
    onSaved: (fields: { plannedMoveOut?: string; noticeRecordedAt?: string; noticeRecordedBy?: string }) => void;
}

/**
 * 🚪 Moving out in the tenant profile (§3.8): record the date the tenant said
 * they will leave. It then shows on Home under "Coming up" and, in the last
 * week, in Today. Mount with `key={unit.id}`.
 */
export function MoveOutNoticeForm({ unit, currentUserEmail, onSaved }: MoveOutNoticeFormProps) {
    const [date, setDate] = useState(unit.plannedMoveOut || "");
    const [isSaving, setIsSaving] = useState(false);
    const dirty = date !== (unit.plannedMoveOut || "");

    const save = async (value: string) => {
        const p = noticePatch(value, unit, currentUserEmail, new Date().toISOString());
        if ("error" in p) { toast.error(p.error); return; }
        setIsSaving(true);
        try {
            if ("clear" in p) {
                await updateDoc(doc(db, "units", unit.id), { plannedMoveOut: deleteField(), noticeRecordedAt: deleteField(), noticeRecordedBy: deleteField() });
                onSaved({ plannedMoveOut: undefined, noticeRecordedAt: undefined, noticeRecordedBy: undefined });
                setDate("");
                toast.success("Move-out notice cleared.");
            } else {
                await updateDoc(doc(db, "units", unit.id), p.set);
                onSaved(p.set);
                toast.success("Move-out date saved. It shows on Home under Coming up.");
            }
        } catch (err) {
            console.error(err);
            toast.error("Failed to save the move-out date.");
        } finally {
            setIsSaving(false);
        }
    };

    return (
        <form onSubmit={(e) => { e.preventDefault(); if (dirty) save(date); }} className="border-t border-gray-200 pt-4 mb-4 space-y-2">
            <h3 className="text-sm font-bold text-gray-800">🚪 Moving out</h3>
            <label htmlFor="notice-date" className="block text-[11px] font-bold text-gray-500 uppercase">Planned move-out date (notice given)</label>
            <div className="flex gap-2">
                <input id="notice-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} className="flex-1 px-3 py-2 border border-gray-300 rounded-md text-sm" />
                <button type="submit" disabled={isSaving || !dirty} className="px-4 min-h-11 bg-pink-600 text-white rounded-lg text-sm font-bold hover:bg-pink-700 disabled:bg-pink-300">{isSaving ? "Saving…" : "Save"}</button>
            </div>
            {unit.plannedMoveOut && (
                <div className="flex justify-between items-center text-[11px] text-gray-500">
                    <span>Noted{unit.noticeRecordedAt ? ` ${new Date(unit.noticeRecordedAt).toLocaleDateString("en-IN")}` : ""}{unit.noticeRecordedBy ? ` by ${unit.noticeRecordedBy}` : ""}</span>
                    <button type="button" disabled={isSaving} onClick={() => save("")} className="text-red-600 font-bold min-h-11 px-2">Clear notice</button>
                </div>
            )}
        </form>
    );
}
