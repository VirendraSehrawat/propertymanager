"use client";

import { summarizeSecurityDeposits, type SecurityLedgerEntry } from "@/lib/securityDeposits";

interface Props {
    /** Daily Ledger entries already scoped to the selected day/month and building. */
    entries: (SecurityLedgerEntry & { buildingName?: string })[];
    scopeLabel: string;
}

/** 🔐 Security deposited: deposits collected in the selected period, from the Daily Ledger. */
export function SecurityDepositedSection({ entries, scopeLabel }: Props) {
    const s = summarizeSecurityDeposits(entries);
    if (s.deposits.length === 0 && s.refunded === 0) {
        return (
            <div className="bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 text-xs text-amber-800">
                🔐 No security deposits recorded for {scopeLabel}.
            </div>
        );
    }
    return (
        <details open className="bg-amber-50 border border-amber-200 rounded-xl overflow-hidden">
            <summary className="px-3 py-2 cursor-pointer flex items-center justify-between gap-2 min-h-11">
                <span className="text-sm font-bold text-amber-900">🔐 Security deposited · {scopeLabel}</span>
                <span className="text-sm font-bold text-amber-900">₹{s.collected.toLocaleString("en-IN")}</span>
            </summary>
            <div className="px-3 pb-3 space-y-2">
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-gray-700">
                    <span>💵 Cash <b>₹{s.byMode.cash.toLocaleString("en-IN")}</b></span>
                    <span>📱 UPI / Bank <b>₹{s.byMode.digital.toLocaleString("en-IN")}</b></span>
                    {s.byMode.unspecified > 0 && <span>❔ Mode not recorded <b>₹{s.byMode.unspecified.toLocaleString("en-IN")}</b></span>}
                    {s.refunded > 0 && <span>↩️ Refunded <b className="text-red-700">₹{s.refunded.toLocaleString("en-IN")}</b> · Net <b>₹{s.net.toLocaleString("en-IN")}</b></span>}
                </div>
                <ul className="divide-y divide-amber-100 bg-white rounded-lg border border-amber-100">
                    {s.deposits.map((d, i) => (
                        <li key={d.id ?? i} className="flex justify-between gap-3 px-3 py-2 text-xs">
                            <span className="min-w-0">
                                <span className="font-bold text-gray-800">{d.unitNumber || "—"}</span>
                                {d.tenantName && <span className="text-gray-500"> · {d.tenantName}</span>}
                                <span className="block text-[10px] text-gray-400">
                                    {d.date}{d.paymentMode ? ` · ${d.paymentMode.toUpperCase()}` : ""}{d.paymentReference ? ` · ${d.paymentReference}` : ""}
                                </span>
                            </span>
                            <span className="font-bold text-green-700 shrink-0">+₹{Number(d.amount).toLocaleString("en-IN")}</span>
                        </li>
                    ))}
                </ul>
            </div>
        </details>
    );
}
