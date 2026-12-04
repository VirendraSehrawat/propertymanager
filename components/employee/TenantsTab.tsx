"use client";

import { useState } from "react";
import type { Unit } from "@/types";
import { formerTenants, matchesFormerTenant, type FormerTenant, type FormerTenantEdit } from "@/lib/formerTenants";

interface TenantsTabProps {
    allUnits: Unit[];
    /** Opens the full tenant profile (name, phone, email, billing, documents). */
    onEditCurrent: (unit: Unit) => void;
    /** Saves new name/phone/email onto every past stay of a former tenant. */
    onSaveFormer: (key: string, edit: FormerTenantEdit) => Promise<void>;
}

const fmt = (d?: string) => (d ? new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "?");

/** One place to browse and edit current and former tenants. */
export function TenantsTab({ allUnits, onEditCurrent, onSaveFormer }: TenantsTabProps) {
    const [view, setView] = useState<"current" | "former">("current");
    const [search, setSearch] = useState("");
    const [editing, setEditing] = useState<FormerTenant | null>(null);
    const [form, setForm] = useState<FormerTenantEdit>({ name: "", phone: "", email: "" });
    const [saving, setSaving] = useState(false);

    const q = search.toLowerCase().trim();
    const current = allUnits
        .filter(u => u.status === "occupied")
        .filter(u => !q || [u.tenantName, u.tenantEmail, u.tenantPhone, u.unitNumber].some(v => (v || "").toLowerCase().includes(q)))
        .sort((a, b) => (a.tenantName || "").localeCompare(b.tenantName || ""));
    const allFormer = formerTenants(allUnits);
    const former = allFormer.filter(t => matchesFormerTenant(t, search));
    const currentCount = allUnits.filter(u => u.status === "occupied").length;

    const openEdit = (t: FormerTenant) => { setEditing(t); setForm({ name: t.name, phone: t.phone, email: t.email }); };
    const save = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!editing) return;
        setSaving(true);
        try { await onSaveFormer(editing.key, form); setEditing(null); } finally { setSaving(false); }
    };

    const tab = (id: "current" | "former", label: string) => (
        <button onClick={() => setView(id)} className={`flex-1 py-2 rounded-md text-sm font-medium ${view === id ? "bg-blue-600 text-white" : "bg-gray-100 text-gray-600"}`}>{label}</button>
    );

    return (
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-4 space-y-3">
            <h2 className="text-lg font-bold text-gray-800">👥 Tenants</h2>
            <div className="flex gap-2">
                {tab("current", `Current (${currentCount})`)}
                {tab("former", `Former (${allFormer.length})`)}
            </div>
            <input type="text" placeholder="🔍 Search name, phone, email or unit..." value={search} onChange={(e) => setSearch(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm" />

            {view === "current" ? (
                current.length === 0 ? <p className="text-sm text-gray-400 text-center py-6">No tenants found.</p> : current.map(u => (
                    <div key={u.id} className="border border-gray-100 rounded-lg p-3 flex justify-between items-start gap-3">
                        <div className="text-xs text-gray-600 min-w-0">
                            <p className="font-bold text-gray-900 text-sm">{u.tenantName || u.tenantEmail || "—"} <span className="text-[10px] font-bold bg-orange-100 text-orange-700 px-1.5 py-0.5 rounded">{u.unitNumber}</span></p>
                            {u.tenantPhone && <p>📞 {u.tenantPhone}</p>}
                            {u.tenantEmail && <p className="truncate">✉️ {u.tenantEmail}</p>}
                            <p className="text-gray-400">Since {fmt(u.moveInDate)}</p>
                        </div>
                        <button onClick={() => onEditCurrent(u)} className="shrink-0 text-xs text-indigo-600 hover:underline min-h-11 px-2">✏️ Edit</button>
                    </div>
                ))
            ) : (
                former.length === 0 ? <p className="text-sm text-gray-400 text-center py-6">No former tenants found.</p> : former.map(t => (
                    <div key={t.key} className="border border-gray-100 rounded-lg p-3 flex justify-between items-start gap-3">
                        <div className="text-xs text-gray-600 min-w-0">
                            <p className="font-bold text-gray-900 text-sm">{t.name || t.email || t.phone || "Unknown"}</p>
                            {t.phone && <p>📞 {t.phone}</p>}
                            {t.email && <p className="truncate">✉️ {t.email}</p>}
                            <p className="text-gray-400">🏠 {t.lastUnitNumber} · {fmt(t.lastMoveIn)} → {fmt(t.lastMoveOut)}{t.stays > 1 ? ` · ${t.stays} stays` : ""}</p>
                        </div>
                        <button onClick={() => openEdit(t)} className="shrink-0 text-xs text-indigo-600 hover:underline min-h-11 px-2">✏️ Edit</button>
                    </div>
                ))
            )}

            {editing && (
                <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4" onClick={() => setEditing(null)}>
                    <form onSubmit={save} className="bg-white p-6 rounded-xl shadow-xl max-w-md w-full space-y-3" onClick={(e) => e.stopPropagation()}>
                        <h3 className="text-lg font-bold text-gray-800">Edit former tenant</h3>
                        <p className="text-xs text-gray-500">Updates every past stay on record for this person.</p>
                        <input type="text" placeholder="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm" />
                        <input type="tel" placeholder="Phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm" />
                        <input type="email" placeholder="Email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm" />
                        <div className="flex gap-2">
                            <button type="button" onClick={() => setEditing(null)} className="flex-1 py-2 border border-gray-300 rounded-md text-sm text-gray-600">Cancel</button>
                            <button type="submit" disabled={saving} className="flex-1 py-2 bg-blue-600 text-white rounded-md text-sm font-medium disabled:bg-blue-400">{saving ? "Saving..." : "Save"}</button>
                        </div>
                    </form>
                </div>
            )}
        </div>
    );
}
