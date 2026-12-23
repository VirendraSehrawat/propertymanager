"use client";

import { useEffect, useMemo, useState } from "react";
import { collection, getDocs, limit, orderBy, query, where } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { COL } from "@/lib/collections";
import { localDateKey } from "@/lib/payments";
import { summarizeUsage } from "@/lib/usageSummary";
import type { UsageEvent } from "@/lib/usage";

const RANGES = [7, 30, 90] as const;
const MAX_EVENTS = 5000;

const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** 📈 Usage: how each staff member uses the app, from `usageEvents`. */
export function AdminUsageTab() {
    const [days, setDays] = useState<(typeof RANGES)[number]>(7);
    const [events, setEvents] = useState<(UsageEvent & { id: string })[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [selected, setSelected] = useState<string | null>(null);

    useEffect(() => {
        let cancelled = false;
        const since = new Date(Date.now() - days * 86_400_000).toISOString();
        getDocs(query(collection(db, COL.usageEvents), where("at", ">=", since), orderBy("at", "desc"), limit(MAX_EVENTS)))
            .then(snap => { if (!cancelled) { setEvents(snap.docs.map(d => ({ id: d.id, ...(d.data() as UsageEvent) }))); setError(""); } })
            .catch(err => { console.error(err); if (!cancelled) setError("Could not load usage."); })
            .finally(() => { if (!cancelled) setLoading(false); });
        return () => { cancelled = true; };
    }, [days]);

    const rows = useMemo(() => summarizeUsage(events, iso => localDateKey(new Date(iso))), [events]);
    const timeline = useMemo(() => events.filter(e => e.uid === selected).slice(0, 100), [events, selected]);
    const truncated = events.length >= MAX_EVENTS;

    return (
        <div className="bg-white rounded-xl shadow-sm border border-indigo-200 overflow-hidden">
            <div className="bg-indigo-50 px-5 py-4 border-b border-indigo-200 flex justify-between items-center flex-wrap gap-2">
                <div>
                    <h2 className="text-lg font-bold text-indigo-800">📈 App usage</h2>
                    <p className="text-xs text-indigo-600 mt-0.5">Sessions, screens and key actions per user. No tenant data is recorded.</p>
                </div>
                <div className="flex gap-1">
                    {RANGES.map(r => (
                        <button key={r} onClick={() => { setLoading(true); setDays(r); }} className={`text-xs font-bold px-3 py-2 rounded-lg min-h-11 ${days === r ? "bg-indigo-600 text-white" : "bg-white text-indigo-700 border border-indigo-200"}`}>{r} days</button>
                    ))}
                </div>
            </div>
            <div className="p-4 space-y-3">
                {loading && <p className="text-sm text-gray-500 text-center py-6">Loading…</p>}
                {error && <p className="text-sm text-red-600 text-center py-6">{error}</p>}
                {!loading && !error && rows.length === 0 && <p className="text-sm text-gray-500 text-center py-6">No usage recorded in the last {days} days.</p>}
                {truncated && <p className="text-[11px] text-amber-700">Showing the latest {MAX_EVENTS} events; pick a shorter range for complete numbers.</p>}
                {rows.length > 0 && (
                    <div className="overflow-x-auto">
                        <table className="w-full text-xs">
                            <thead>
                                <tr className="text-left text-gray-500 border-b">
                                    <th className="py-2 pr-3">User</th><th className="pr-3">Last seen</th><th className="pr-3 text-right">Active days</th>
                                    <th className="pr-3 text-right">Sessions</th><th className="pr-3 text-right">Actions</th><th>Top screens</th>
                                </tr>
                            </thead>
                            <tbody>
                                {rows.map(r => (
                                    <tr key={r.uid} onClick={() => setSelected(selected === r.uid ? null : r.uid)} className={`border-b border-gray-100 cursor-pointer hover:bg-indigo-50 ${selected === r.uid ? "bg-indigo-50" : ""}`}>
                                        <td className="py-2 pr-3 font-medium text-gray-800">{r.email || r.uid}<span className="block text-[10px] text-gray-400">{r.role}</span></td>
                                        <td className="pr-3">{when(r.lastSeen)}</td>
                                        <td className="pr-3 text-right font-bold">{r.activeDays}</td>
                                        <td className="pr-3 text-right">{r.sessions}</td>
                                        <td className="pr-3 text-right">{r.actions}</td>
                                        <td className="text-gray-600">{r.topTabs.map(t => `${t.tab} (${t.count})`).join(", ") || "—"}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
                {selected && (
                    <div className="border border-indigo-200 rounded-lg p-3 space-y-2">
                        <p className="text-xs font-bold text-indigo-800">Recent activity</p>
                        <p className="text-[11px] text-gray-600">{rows.find(r => r.uid === selected)?.actionCounts.map(a => `${a.action} ×${a.count}`).join(" · ") || "No key actions in this range."}</p>
                        <ul className="divide-y divide-gray-100 max-h-72 overflow-y-auto">
                            {timeline.map(e => (
                                <li key={e.id} className="flex justify-between gap-3 py-1.5 text-xs">
                                    <span>{e.type === "session_start" ? "▶ Opened the app" : e.type === "tab_view" ? `👁 ${e.tab}` : `✔ ${e.action}`}</span>
                                    <span className="text-gray-400 shrink-0">{when(e.at)} · {e.device}</span>
                                </li>
                            ))}
                        </ul>
                    </div>
                )}
            </div>
        </div>
    );
}
