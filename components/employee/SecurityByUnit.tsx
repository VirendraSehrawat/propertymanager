"use client";

import { useMemo, useState } from "react";

interface UnitLike {
    id: string;
    unitNumber: string;
    status?: string;
    tenantName?: string;
    buildingId?: string;
    securityDeposit?: number;
    securityCollectedAt?: string;
}

/** 🏠 Security by apartment: search any unit and see the deposit held for its current tenant. */
export function SecurityByUnit({ units, buildingId }: { units: UnitLike[]; buildingId?: string }) {
    const [query, setQuery] = useState("");
    const rows = useMemo(() => {
        const q = query.trim().toLowerCase();
        return units
            .filter(u => !buildingId || u.buildingId === buildingId)
            .filter(u => !q || u.unitNumber.toLowerCase().includes(q) || (u.tenantName || "").toLowerCase().includes(q))
            .sort((a, b) => a.unitNumber.localeCompare(b.unitNumber, undefined, { numeric: true }));
    }, [units, query, buildingId]);

    return (
        <details className="bg-white border border-gray-200 rounded-xl overflow-hidden">
            <summary className="px-3 py-2 cursor-pointer text-sm font-bold text-gray-800 min-h-11 flex items-center">🏠 Security by apartment</summary>
            <div className="px-3 pb-3 space-y-2">
                <input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search unit or tenant"
                    aria-label="Search apartment"
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
                />
                <ul className="divide-y divide-gray-100 max-h-80 overflow-y-auto">
                    {rows.map(u => {
                        const amount = Number(u.securityDeposit) || 0;
                        const collected = !!u.securityCollectedAt;
                        return (
                            <li key={u.id} className="flex justify-between gap-3 py-2 text-xs">
                                <span className="min-w-0">
                                    <span className="font-bold text-gray-800">{u.unitNumber}</span>
                                    {u.tenantName && <span className="text-gray-500"> · {u.tenantName}</span>}
                                    {u.status === "vacant" && <span className="text-gray-400"> · vacant</span>}
                                </span>
                                <span className="text-right shrink-0">
                                    {collected ? (
                                        <>
                                            <b className="text-green-700">₹{amount.toLocaleString("en-IN")}</b>
                                            <span className="block text-[10px] text-gray-400">collected {new Date(u.securityCollectedAt!).toLocaleDateString("en-IN")}</span>
                                        </>
                                    ) : amount > 0 ? (
                                        <span className="text-amber-700">₹{amount.toLocaleString("en-IN")} noted, not collected</span>
                                    ) : (
                                        <span className="text-gray-400">Not collected</span>
                                    )}
                                </span>
                            </li>
                        );
                    })}
                    {rows.length === 0 && <li className="py-3 text-center text-xs text-gray-500">No apartments match.</li>}
                </ul>
            </div>
        </details>
    );
}
