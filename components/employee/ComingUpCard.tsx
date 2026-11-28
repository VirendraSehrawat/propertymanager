"use client";

import { moveOutWhen, parseLocalDate, type UpcomingMoveOut, COMING_UP_DAYS } from "@/lib/moveOuts";

interface ComingUpCardProps {
    moveOuts: UpcomingMoveOut[];
    buildingNames?: Record<string, string>;
    /** Opens the Checklist tab as a move-out checklist for the unit. */
    onOpenMoveOutChecklist?: (unitId: string) => void;
    /** Opens the tenant profile (where the notice date is set). */
    onOpenProfile?: (unitId: string) => void;
}

const btn = "inline-flex items-center min-h-11 text-xs font-bold px-3 rounded-md border transition";

/**
 * 🗓 Coming up (30 days) on Home (§3.8): tenants who gave notice or whose lease
 * ends soon, so the move-out checklist, deposit and final bill aren't rushed.
 * Hidden when there's nothing coming up.
 */
export function ComingUpCard({ moveOuts, buildingNames = {}, onOpenMoveOutChecklist, onOpenProfile }: ComingUpCardProps) {
    if (moveOuts.length === 0) return null;
    return (
        <div className="bg-white rounded-xl shadow-sm border border-pink-200 overflow-hidden">
            <div className="bg-pink-50 px-4 py-3 border-b border-pink-200 flex justify-between items-center">
                <div>
                    <h3 className="text-sm font-bold text-pink-900">🗓 Coming up ({COMING_UP_DAYS} days)</h3>
                    <p className="text-[10px] text-pink-700 mt-0.5">Move-outs: notice given or lease ending</p>
                </div>
                <span className="text-xs font-bold bg-pink-200 text-pink-900 px-2 py-0.5 rounded-full">{moveOuts.length}</span>
            </div>
            <ul className="divide-y divide-gray-100">
                {moveOuts.map(m => (
                    <li key={m.unitId} className="px-4 py-2.5">
                        <div className="flex justify-between items-start gap-2">
                            <div className="min-w-0">
                                <p className="font-bold text-gray-900 text-sm">
                                    📦 {m.unitNumber}{" "}
                                    <span className={`text-[10px] font-medium ${m.daysLeft < 0 ? "text-red-700" : "text-pink-700"}`}>{moveOutWhen(m)}</span>
                                </p>
                                <p className="text-[11px] text-gray-600 truncate">
                                    {m.tenantName || "—"} · {parseLocalDate(m.date)?.toLocaleDateString("en-IN", { day: "numeric", month: "short" })}
                                    {buildingNames[m.buildingId] ? ` · ${buildingNames[m.buildingId]}` : ""}
                                </p>
                            </div>
                            <span className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded shrink-0 ${m.source === "notice" ? "bg-amber-100 text-amber-800" : "bg-gray-100 text-gray-700"}`}>
                                {m.source === "notice" ? "Notice" : "Lease"}
                            </span>
                        </div>
                        <div className="flex gap-2 mt-1.5">
                            {onOpenMoveOutChecklist && (
                                <button type="button" onClick={() => onOpenMoveOutChecklist(m.unitId)} className={`${btn} bg-pink-50 border-pink-200 text-pink-700 hover:bg-pink-100`}>📋 Move-out checklist</button>
                            )}
                            {onOpenProfile && (
                                <button type="button" onClick={() => onOpenProfile(m.unitId)} className={`${btn} bg-gray-50 border-gray-200 text-gray-700 hover:bg-gray-100`}>👤 Profile</button>
                            )}
                        </div>
                    </li>
                ))}
            </ul>
        </div>
    );
}
