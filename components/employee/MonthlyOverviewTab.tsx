"use client";

import { ownBalance } from "@/lib/balance";
import { useMemo, useState } from "react";
import { localDateKey } from "@/lib/payments";
import { collectedSplit, pendingSplit, stripBillingPeriodSuffix } from "@/lib/allocation";
import { categoryEmoji, normalizeExpenseCategory } from "@/lib/expenses";
import { paymentReminderText, telLink, whatsAppLink } from "@/lib/contact";
import { followUpStatus, type FollowUp, type FollowUpPayment } from "@/lib/followUp";
import { isSameTenant } from "@/lib/paymentDue";
import { securityMonthSummary } from "@/lib/securitySettlement";
import { LogFollowUpModal } from "./modals/LogFollowUpModal";

interface Unit {
    id: string;
    unitNumber: string;
    buildingId?: string;
    status?: string;
    tenantName?: string;
    tenantEmail?: string;
    tenantPhone?: string;
    baseRent?: number;
    /** Reading saved on the meter round without an invoice yet. */
    meterDraft?: { billingMonth: string };
    followUps?: FollowUp[];
}

interface Building { id: string; name: string; }

interface Invoice {
    id: string;
    unitId: string;
    unitNumber?: string;
    tenantEmail?: string;
    billingPeriod?: string;
    status?: string;
    baseRent?: number;
    electricityCharge?: number;
    totalAmount?: number;
    amountPaid?: number;
    /** Grouped under a corporate master invoice — settled from that card, not per unit. */
    masterInvoiceId?: string;
}

interface Props {
    allUnits: Unit[];
    buildings: Building[];
    allInvoices: Invoice[];
    /** Optional — enables the "Expenses by Category" section for the selected month. */
    allExpenses?: Array<{ amount: number; category?: string; date?: string; createdAt?: string; buildingId?: string }>;
    /** Opens Collections' Record Payment for this invoice. */
    onRecordPayment?: (invoiceId: string) => void;
    /** Opens Collections (corporate-grouped invoices are settled from the master invoice). */
    onOpenCollections?: () => void;
    /** Opens the Meter tab on this unit and billing month ("YYYY-MM"). */
    onEnterMeter?: (unitId: string, billingMonth: string) => void;
    /** Daily Ledger rows — security deposits collected and refunded by checkout. */
    dailyLedgerEntries?: Array<{ date?: string; direction?: string; category?: string; amount?: number; unitId?: string; unitNumber?: string; tenantName?: string; buildingId?: string; deleted?: boolean }>;
    /** Ledger payment rows — show whether a promise to pay was kept (§3.5). */
    allLedgerEntries?: Array<FollowUpPayment & { type?: string; unitNumber?: string }>;
    /** Staff email; enables 📝 Log follow-up when set. */
    currentUserEmail?: string;
    /** Called with "YYYY-MM" when an older month is picked, so the page can load it (§7.1). */
    onNeedHistory?: (ym: string) => void;
}

// Local (IST) month — toISOString() is still last month until 05:30 on the 1st.
const currentMonthISO = () => localDateKey(new Date()).slice(0, 7);

// "September 2026" ↔ "2026-09"
const monthNameFromISO = (iso: string) => {
    const [y, m] = iso.split("-");
    return new Date(Number(y), Number(m) - 1).toLocaleString("default", { month: "long", year: "numeric" });
};

type Group = "paid" | "rentPending" | "electricityPending" | "noInvoice";

const GROUP_META: Record<Group, { label: string; emoji: string; color: string; bg: string; border: string }> = {
    paid: { label: "Rent Paid", emoji: "✅", color: "text-green-800", bg: "bg-green-50", border: "border-green-200" },
    rentPending: { label: "Rent Pending", emoji: "⏳", color: "text-red-800", bg: "bg-red-50", border: "border-red-200" },
    electricityPending: { label: "Electricity Pending", emoji: "⚡", color: "text-amber-800", bg: "bg-amber-50", border: "border-amber-200" },
    noInvoice: { label: "No Invoice Yet", emoji: "📭", color: "text-gray-700", bg: "bg-gray-50", border: "border-gray-200" },
};

export function MonthlyOverviewTab({ allUnits, buildings, allInvoices, allExpenses = [], onRecordPayment, onOpenCollections, onEnterMeter, allLedgerEntries = [], dailyLedgerEntries = [], currentUserEmail, onNeedHistory }: Props) {
    const [followUpFor, setFollowUpFor] = useState<{ unit: Unit; remaining: number } | null>(null);
    const [selectedMonth, setSelectedMonth] = useState<string>(currentMonthISO());
    const [buildingFilter, setBuildingFilter] = useState<string>("");
    const [expandedGroups, setExpandedGroups] = useState<Record<Group, boolean>>({
        paid: false,
        rentPending: true,
        electricityPending: true,
        noInvoice: true,
    });

    const monthLabel = useMemo(() => monthNameFromISO(selectedMonth), [selectedMonth]);

    // Occupied units, optionally filtered by building
    const scopedUnits = useMemo(() => {
        return allUnits
            .filter(u => u.status === "occupied")
            .filter(u => !buildingFilter || u.buildingId === buildingFilter);
    }, [allUnits, buildingFilter]);

    // Group each occupied unit by its invoice status for the selected month
    const grouped = useMemo(() => {
        const groups: Record<Group, Array<{ unit: Unit; invoice?: Invoice; buildingName: string }>> = {
            paid: [], rentPending: [], electricityPending: [], noInvoice: []
        };

        scopedUnits.forEach(unit => {
            // Prefer the regular invoice; fall back to a suffixed one for the
            // same month (e.g. "October 2026 (Move-in)") so new tenants don't
            // show up as "No Invoice Yet".
            const invoice = allInvoices.find(
                inv => inv.unitId === unit.id && inv.billingPeriod === monthLabel
            ) ?? allInvoices.find(
                inv => inv.unitId === unit.id && stripBillingPeriodSuffix(inv.billingPeriod) === monthLabel
            );
            const buildingName = buildings.find(b => b.id === unit.buildingId)?.name || "—";

            if (!invoice) {
                groups.noInvoice.push({ unit, buildingName });
                return;
            }

            const total = Number(invoice.totalAmount || 0);
            const paid = Number(invoice.amountPaid || 0);

            const isFullyPaid = invoice.status === "paid" || paid >= total;

            if (isFullyPaid) {
                groups.paid.push({ unit, invoice, buildingName });
            } else {
                // Rent-first classification: pending rent takes precedence,
                // then pending electricity. Matches `pendingSplit` so a
                // partial payment moves the invoice out of "Rent Pending"
                // only once rent is fully covered.
                const { pendingRent, pendingElectricity } = pendingSplit(invoice);
                if (pendingRent > 0) groups.rentPending.push({ unit, invoice, buildingName });
                else if (pendingElectricity > 0) groups.electricityPending.push({ unit, invoice, buildingName });
                else groups.paid.push({ unit, invoice, buildingName });
            }
        });

        return groups;
    }, [scopedUnits, allInvoices, monthLabel, buildings]);

    const totals = useMemo(() => {
        // Rent-first: sum the *outstanding* rent/electricity buckets across
        // every invoice in the non-paid group. The old logic bucketed the
        // whole `total − paid` remainder under a single group, so a partial
        // that owed both ₹ rent and ₹ elec was double-counted as rent-only.
        const rentFirstDue = (arr: Array<{ invoice?: Invoice }>) => {
            let rent = 0, elec = 0, paidSoFar = 0, totalAmt = 0;
            arr.forEach(r => {
                if (!r.invoice) return;
                const { pendingRent, pendingElectricity } = pendingSplit(r.invoice);
                const { collectedTotal } = collectedSplit(r.invoice);
                rent += pendingRent;
                elec += pendingElectricity;
                paidSoFar += collectedTotal;
                totalAmt += Number(r.invoice.totalAmount || 0);
            });
            return { total: totalAmt, paid: paidSoFar, due: rent + elec, dueRent: rent, dueElec: elec };
        };
        const collectAmounts = (arr: Array<{ invoice?: Invoice }>) => {
            // Paid group: sum collected using the same rent-first rule so
            // legacy paid invoices (amountPaid=0, status=paid) still show ₹.
            let paidAmt = 0, totalAmt = 0;
            arr.forEach(r => {
                if (!r.invoice) return;
                paidAmt += collectedSplit(r.invoice).collectedTotal;
                totalAmt += Number(r.invoice.totalAmount || 0);
            });
            return { total: totalAmt, paid: paidAmt, due: Math.max(0, totalAmt - paidAmt) };
        };
        return {
            paid: collectAmounts(grouped.paid),
            rentPending: rentFirstDue(grouped.rentPending),
            electricityPending: rentFirstDue(grouped.electricityPending),
            noInvoice: { total: 0, paid: 0, due: 0 },
        };
    }, [grouped]);

    const toggleGroup = (g: Group) => setExpandedGroups(prev => ({ ...prev, [g]: !prev[g] }));

    // Expenses-by-category for the selected month (and building filter), mirroring
    // the "📊 By Category" breakdown already shown in the Expenses tab.
    const expenseBreakdown = useMemo(() => {
        const scoped = allExpenses.filter(e => {
            const d = e.date || (e.createdAt || "").slice(0, 10);
            if (!(d || "").startsWith(selectedMonth)) return false;
            if (buildingFilter && e.buildingId !== buildingFilter) return false;
            return true;
        });
        const byCat = new Map<string, { total: number; count: number }>();
        scoped.forEach(e => {
            const key = normalizeExpenseCategory(e.category);
            const prev = byCat.get(key) || { total: 0, count: 0 };
            byCat.set(key, { total: prev.total + Number(e.amount || 0), count: prev.count + 1 });
        });
        const rows = Array.from(byCat.entries())
            .map(([category, v]) => ({ category, ...v }))
            .sort((a, b) => b.total - a.total);
        return { rows, total: rows.reduce((s, r) => s + r.total, 0) };
    }, [allExpenses, selectedMonth, buildingFilter]);

    const security = useMemo(() => securityMonthSummary({
        daily: dailyLedgerEntries,
        ledger: allLedgerEntries,
        ym: selectedMonth,
        buildingId: buildingFilter || undefined,
        unitBuilding: id => allUnits.find(u => u.id === id)?.buildingId,
        tenantOf: id => allUnits.find(u => u.id === id)?.tenantName,
    }), [dailyLedgerEntries, allLedgerEntries, selectedMonth, buildingFilter, allUnits]);

    const actionClass = "inline-flex items-center gap-1 min-h-11 px-3 rounded-md text-xs font-bold border transition";

    const renderActions = (entry: { unit: Unit; invoice?: Invoice }, group: Group) => {
        const { unit, invoice } = entry;
        if (group === "paid") return null;

        if (!invoice) {
            if (!onEnterMeter) return null;
            const drafted = unit.meterDraft?.billingMonth === selectedMonth;
            return (
                <button type="button" onClick={() => onEnterMeter(unit.id, selectedMonth)} className={`${actionClass} ${drafted ? "border-purple-300 bg-purple-100 text-purple-800" : "border-purple-200 bg-purple-50 text-purple-700"} hover:bg-purple-200`}>
                    {drafted ? "📝 Draft saved — generate invoice" : "⚡ Enter meter"}
                </button>
            );
        }

        const total = Number(invoice.totalAmount || 0);
        const paid = Number(invoice.amountPaid || 0);
        const remaining = Math.max(0, total - paid);
        const tel = telLink(unit.tenantPhone);
        const wa = whatsAppLink(unit.tenantPhone, paymentReminderText({
            tenantName: unit.tenantName,
            unitNumber: unit.unitNumber,
            billingPeriod: invoice.billingPeriod || monthLabel,
            remaining,
            paid,
        }));
        const isCorporate = Boolean(invoice.masterInvoiceId);
        const pay = isCorporate ? onOpenCollections : onRecordPayment && (() => onRecordPayment(invoice.id));
        return (
            <>
                {pay && (
                    <button type="button" onClick={pay} className={`${actionClass} border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100`} title={isCorporate ? "Grouped under a corporate invoice — settle it from Collections" : undefined}>
                        💳 {isCorporate ? "Corporate → Collections" : "Record payment"}
                    </button>
                )}
                {tel && (
                    <a href={tel} className={`${actionClass} border-green-200 bg-green-50 text-green-700 hover:bg-green-100`}>📞 Call</a>
                )}
                {wa && (
                    <a href={wa} target="_blank" rel="noopener noreferrer" className={`${actionClass} border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100`}>💬 WhatsApp</a>
                )}
                {!tel && <span className="text-[10px] text-gray-400 self-center">No phone saved</span>}
                {currentUserEmail && isSameTenant(invoice, unit) && (
                    <button type="button" onClick={() => setFollowUpFor({ unit, remaining })} className={`${actionClass} border-gray-300 bg-white text-gray-700 hover:bg-gray-50`}>📝 Log follow-up</button>
                )}
            </>
        );
    };

    const renderRow = (entry: { unit: Unit; invoice?: Invoice; buildingName: string }, group: Group) => {
        const { unit, invoice, buildingName } = entry;
        const actions = renderActions(entry, group);
        return (
            <div key={unit.id} className="px-3 py-2 border-b border-gray-100 last:border-0">
                <div className="flex justify-between items-start gap-3">
                    <div className="min-w-0 flex-1">
                        <p className="text-sm font-bold text-gray-900">{unit.unitNumber} <span className="text-[10px] text-gray-500 font-normal">· {buildingName}</span></p>
                        <p className="text-[11px] text-gray-600">{unit.tenantName || "—"}{unit.tenantEmail ? ` · ${unit.tenantEmail}` : ""}</p>
                        {group !== "paid" && invoice && isSameTenant(invoice, unit) && (() => {
                            const label = followUpStatus(unit, allLedgerEntries, new Date()).label;
                            return label ? <p className="text-[10px] text-gray-600">📝 {label}</p> : null;
                        })()}
                        {invoice && (
                            <div className="mt-1 text-[10px] text-gray-500 flex gap-2 flex-wrap">
                                <span>Rent ₹{Number(invoice.baseRent || 0).toLocaleString("en-IN")}</span>
                                <span>Elec ₹{Number(invoice.electricityCharge || 0).toLocaleString("en-IN")}</span>
                                <span>Paid ₹{Number(invoice.amountPaid || 0).toLocaleString("en-IN")}</span>
                            </div>
                        )}
                    </div>
                    <div className="text-right shrink-0">
                        {invoice ? (
                            <>
                                <p className="text-sm font-bold text-gray-900">₹{Number(invoice.totalAmount || 0).toLocaleString("en-IN")}</p>
                                {group !== "paid" && (
                                    <p className="text-[10px] font-bold text-red-600">DUE ₹{ownBalance(invoice).toLocaleString("en-IN")}</p>
                                )}
                            </>
                        ) : (
                            <p className="text-[10px] text-gray-400">Base rent ₹{Number(unit.baseRent || 0).toLocaleString("en-IN")}</p>
                        )}
                    </div>
                </div>
                {actions && <div className="mt-1.5 flex flex-wrap gap-1.5">{actions}</div>}
            </div>
        );
    };

    return (
        <div className="space-y-4">
            <div className="bg-white rounded-xl shadow-sm border border-emerald-200 overflow-hidden">
                <div className="bg-emerald-50 px-5 py-4 border-b border-emerald-200">
                    <h2 className="text-lg font-bold text-emerald-800">🏘 Monthly Property Overview</h2>
                    <p className="text-xs text-emerald-600 mt-0.5">Apartments grouped by rent & electricity status for the selected month</p>
                </div>

                <div className="p-4 space-y-4">
                    {/* Month & Building selectors */}
                    <div className="grid grid-cols-2 gap-2">
                        <input type="month" value={selectedMonth} onChange={(e) => { setSelectedMonth(e.target.value); onNeedHistory?.(e.target.value); }} className="px-3 py-2 border border-gray-300 rounded-lg text-sm" />
                        <select value={buildingFilter} onChange={(e) => setBuildingFilter(e.target.value)} className="px-3 py-2 border border-gray-300 rounded-lg text-sm">
                            <option value="">All Buildings</option>
                            {buildings.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                        </select>
                    </div>

                    {/* KPI cards */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        <div className="bg-green-50 border border-green-200 rounded-xl p-3 text-center">
                            <p className="text-[10px] font-bold text-green-700 uppercase">Paid</p>
                            <p className="text-lg font-bold text-green-800">{grouped.paid.length}</p>
                            <p className="text-[10px] text-green-600">₹{totals.paid.paid.toLocaleString("en-IN")}</p>
                        </div>
                        <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-center">
                            <p className="text-[10px] font-bold text-red-700 uppercase">Rent Due</p>
                            <p className="text-lg font-bold text-red-800">{grouped.rentPending.length}</p>
                            <p className="text-[10px] text-red-600">₹{totals.rentPending.due.toLocaleString("en-IN")}</p>
                        </div>
                        <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-center">
                            <p className="text-[10px] font-bold text-amber-700 uppercase">Elec. Due</p>
                            <p className="text-lg font-bold text-amber-800">{grouped.electricityPending.length}</p>
                            <p className="text-[10px] text-amber-600">₹{totals.electricityPending.due.toLocaleString("en-IN")}</p>
                        </div>
                        <div className="bg-gray-50 border border-gray-200 rounded-xl p-3 text-center">
                            <p className="text-[10px] font-bold text-gray-700 uppercase">No Invoice</p>
                            <p className="text-lg font-bold text-gray-800">{grouped.noInvoice.length}</p>
                            <p className="text-[10px] text-gray-500">to bill</p>
                        </div>
                    </div>

                    {/* 🔐 Security deposits collected and returned by checkout in the selected month */}
                    {(security.movements.length > 0) && (
                        <div className="mx-5 mt-4 border border-green-200 rounded-lg overflow-hidden" data-testid="security-summary">
                            <div className="bg-green-50 px-3 py-2 text-sm font-bold text-green-800">🔐 Security deposits — {monthLabel}</div>
                            <div className="grid grid-cols-3 text-center text-xs border-b border-green-100">
                                <div className="p-2"><p className="text-gray-500">Deposited</p><p className="font-bold text-green-700">₹{security.collected.toLocaleString("en-IN")}</p></div>
                                <div className="p-2"><p className="text-gray-500">Returned at checkout</p><p className="font-bold text-red-700">₹{security.returned.toLocaleString("en-IN")}</p></div>
                                <div className="p-2"><p className="text-gray-500">Net</p><p className="font-bold text-gray-800">₹{(security.collected - security.returned).toLocaleString("en-IN")}</p></div>
                            </div>
                            {(security.refunded > 0 || security.adjusted > 0) && (
                                <p className="px-3 py-1 text-[10px] text-gray-500">Returned = ₹{security.refunded.toLocaleString("en-IN")} refunded + ₹{security.adjusted.toLocaleString("en-IN")} adjusted in the final bill</p>
                            )}
                            <div className="divide-y divide-gray-100">
                                {security.movements.map((m, i) => (
                                    <div key={`${m.date}-${m.unitNumber}-${m.kind}-${i}`} className="px-3 py-1.5 flex justify-between text-xs">
                                        <span className="text-gray-700">{m.date.slice(8)}/{m.date.slice(5, 7)} · {m.unitNumber}{m.tenantName ? ` · ${m.tenantName}` : ""}</span>
                                        <span className={m.kind === "collected" ? "text-green-700 font-bold" : "text-red-700 font-bold"}>
                                            {m.kind === "collected" ? "Deposited +" : m.kind === "refunded" ? "Refunded −" : "Adjusted −"}₹{m.amount.toLocaleString("en-IN")}
                                        </span>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}

                    {/* 💰 Expenses by Category — scoped to the selected month & building filter */}
                    {expenseBreakdown.rows.length > 0 && (
                        <details className="bg-indigo-50 border border-indigo-200 rounded-xl p-3" open>
                            <summary className="text-xs font-bold text-indigo-800 uppercase cursor-pointer flex justify-between items-center">
                                <span>📊 Expenses by Category — {monthLabel}</span>
                                <span className="text-[10px] font-normal text-indigo-600">
                                    {expenseBreakdown.rows.length} categor{expenseBreakdown.rows.length === 1 ? "y" : "ies"} · ₹{expenseBreakdown.total.toLocaleString("en-IN")}
                                </span>
                            </summary>
                            <div className="mt-2 space-y-1.5">
                                {expenseBreakdown.rows.map(({ category, total, count }) => {
                                    const pct = expenseBreakdown.total > 0 ? Math.round((total / expenseBreakdown.total) * 100) : 0;
                                    return (
                                        <div key={category} className="bg-white border border-indigo-100 rounded-lg px-2.5 py-1.5">
                                            <div className="flex justify-between items-center text-xs">
                                                <span className="font-bold text-gray-800">{categoryEmoji(category)} {category}</span>
                                                <span className="font-bold text-indigo-700">₹{total.toLocaleString("en-IN")} <span className="text-[9px] text-gray-400 font-normal">· {count}</span></span>
                                            </div>
                                            <div className="h-1 bg-indigo-100 rounded-full overflow-hidden mt-1">
                                                <div className="h-full bg-indigo-500" style={{ width: `${pct}%` }} />
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        </details>
                    )}

                    {/* Groups */}
                    {(Object.keys(GROUP_META) as Group[]).map(g => {
                        const meta = GROUP_META[g];
                        const list = grouped[g];
                        const expanded = expandedGroups[g];
                        return (
                            <div key={g} className={`border rounded-lg overflow-hidden ${meta.border}`}>
                                <button onClick={() => toggleGroup(g)} className={`w-full ${meta.bg} px-4 py-2.5 flex justify-between items-center hover:opacity-90`}>
                                    <div className="flex items-center gap-2">
                                        <span>{meta.emoji}</span>
                                        <span className={`text-sm font-bold ${meta.color}`}>{meta.label}</span>
                                        <span className="text-[10px] bg-white/60 rounded-full px-2 py-0.5 font-medium">{list.length}</span>
                                    </div>
                                    <span className={`text-xs ${meta.color}`}>{expanded ? "▲" : "▼"}</span>
                                </button>
                                {expanded && (
                                    <div className="bg-white">
                                        {list.length === 0 ? (
                                            <p className="text-xs text-gray-400 text-center py-4">No units in this group.</p>
                                        ) : (
                                            list.map(entry => renderRow(entry, g))
                                        )}
                                    </div>
                                )}
                            </div>
                        );
                    })}

                    <p className="text-[10px] text-gray-400 text-center">Showing {scopedUnits.length} occupied unit(s) for {monthLabel}</p>
                </div>
            </div>
            <LogFollowUpModal
                unit={followUpFor?.unit ?? null}
                onClose={() => setFollowUpFor(null)}
                currentUserEmail={currentUserEmail || ""}
                remaining={followUpFor?.remaining}
                payments={allLedgerEntries}
            />
        </div>
    );
}
