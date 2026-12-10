/**
 * Monthly collection & expense report (reporter agent).
 *
 * Pure and framework-free. Cash basis: money actually received or paid out in the
 * month, read from `dailyLedger` (inflows) and `expenses`. Billing side: what the
 * invoices of that billing month charged and what is still owed on them.
 *
 * Security deposits and their refunds are reported apart; they are not income or
 * an expense and stay out of the net figure.
 */

import { ownBalance, ownCharges } from "./balance";
import { stripBillingPeriodSuffix } from "./allocation";
import { toBillingYm } from "./billingPeriods";
import { normalizeExpenseCategory } from "./expenses";
import { formatRupees } from "./money";

export interface ReportDailyRow {
    id?: string;
    date?: string;
    direction?: string;
    category?: string;
    amount?: number;
    unitId?: string;
    buildingId?: string;
    paymentMode?: string | null;
    expenseId?: string;
    deleted?: boolean;
}
export interface ReportExpense {
    id: string;
    amount?: number;
    category?: string;
    date?: string;
    createdAt?: string;
    buildingId?: string;
    settled?: boolean;
    deleted?: boolean;
}
export interface ReportInvoice {
    id: string;
    unitId?: string;
    status?: string;
    totalAmount?: number;
    amountPaid?: number;
    carryForward?: number;
    billingPeriod?: string;
    billingYm?: string;
    deleted?: boolean;
}
export interface ReportUnit { id: string; buildingId?: string }

export interface MonthlyReportInput {
    ym: string;
    buildingId?: string;
    buildingNames?: Record<string, string>;
    daily: ReportDailyRow[];
    expenses: ReportExpense[];
    invoices: ReportInvoice[];
    units?: ReportUnit[];
}

export interface Row { key: string; total: number; count: number }

export interface MonthlyReport {
    ym: string;
    buildingId?: string;
    collections: {
        total: number;
        count: number;
        byCategory: Row[];
        byMode: Row[];
        byBuilding: Row[];
    };
    expenses: {
        total: number;
        count: number;
        settled: number;
        unsettled: number;
        byCategory: Row[];
        byBuilding: Row[];
    };
    security: { collected: number; refunded: number };
    /** Outflows in the daily ledger that are neither an expense mirror nor a deposit refund. */
    otherOutflows: number;
    net: number;
    billing: { invoices: number; billed: number; outstanding: number };
    warnings: string[];
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const amt = (n: unknown) => { const v = Number(n); return Number.isFinite(v) ? v : 0; };
const SECURITY_IN = "security-deposit";
const SECURITY_OUT = "Security Refund";

export function isValidYm(ym: string): boolean {
    return /^\d{4}-(0[1-9]|1[0-2])$/.test(ym);
}

function group<T>(items: T[], keyOf: (t: T) => string, amountOf: (t: T) => number): Row[] {
    const m = new Map<string, Row>();
    for (const it of items) {
        const k = keyOf(it);
        const row = m.get(k) || { key: k, total: 0, count: 0 };
        row.total += amountOf(it);
        row.count += 1;
        m.set(k, row);
    }
    return [...m.values()].map(r => ({ ...r, total: r2(r.total) })).sort((a, b) => b.total - a.total || a.key.localeCompare(b.key));
}

export function buildMonthlyReport(input: MonthlyReportInput): MonthlyReport {
    const { ym, buildingId } = input;
    const names = input.buildingNames || {};
    const unitBuilding = new Map((input.units || []).map(u => [u.id, u.buildingId]));
    const buildingOf = (r: { buildingId?: string; unitId?: string }) => r.buildingId || (r.unitId ? unitBuilding.get(r.unitId) : undefined);
    const bName = (id?: string) => (id ? names[id] || id : "(no building)");
    const inScope = (b?: string) => !buildingId || b === buildingId;
    const warnings: string[] = [];

    const rows = input.daily.filter(r => !r.deleted && (r.date || "").startsWith(ym) && inScope(buildingOf(r)));
    const inflows = rows.filter(r => r.direction === "inflow");
    const collected = inflows.filter(r => r.category !== SECURITY_IN);
    const outflows = rows.filter(r => r.direction === "outflow");

    const modeOf = (r: ReportDailyRow) => {
        const m = String(r.paymentMode || "").toLowerCase();
        return m || "unspecified";
    };
    const noMode = collected.filter(r => !r.paymentMode).length;
    if (noMode) warnings.push(`${noMode} collection row(s) have no payment mode.`);
    if (collected.some(r => !buildingOf(r))) warnings.push("Some collection rows have no building (shown as \"(no building)\").");

    const exps = input.expenses.filter(e => !e.deleted && ((e.date || (e.createdAt || "").slice(0, 10)).startsWith(ym)) && inScope(e.buildingId));
    const expTotal = r2(exps.reduce((s, e) => s + amt(e.amount), 0));
    const settled = r2(exps.filter(e => e.settled).reduce((s, e) => s + amt(e.amount), 0));

    // The daily ledger mirrors each expense; a difference means a mirror is missing or orphaned.
    const mirrors = outflows.filter(r => r.expenseId);
    const mirrorTotal = r2(mirrors.reduce((s, r) => s + amt(r.amount), 0));
    if (Math.abs(mirrorTotal - expTotal) > 0.5) {
        warnings.push(`Expenses total ${formatRupees(expTotal)} but their daily-ledger mirrors total ${formatRupees(mirrorTotal)} (difference ${formatRupees(r2(expTotal - mirrorTotal))}). Check for orphaned or missing mirrors.`);
    }

    const refunded = r2(outflows.filter(r => r.category === SECURITY_OUT).reduce((s, r) => s + amt(r.amount), 0));
    const otherOutflows = r2(outflows.filter(r => !r.expenseId && r.category !== SECURITY_OUT).reduce((s, r) => s + amt(r.amount), 0));
    if (otherOutflows > 0) warnings.push(`${formatRupees(otherOutflows)} of daily-ledger outflows are not linked to an expense (not in the expense total).`);

    const collTotal = r2(collected.reduce((s, r) => s + amt(r.amount), 0));

    const invs = input.invoices.filter(i => {
        if (i.deleted || i.status === "written-off") return false;
        const y = i.billingYm || toBillingYm(stripBillingPeriodSuffix(i.billingPeriod || ""));
        if (y !== ym) return false;
        return inScope(i.unitId ? unitBuilding.get(i.unitId) : undefined);
    });
    if (buildingId && invs.length === 0 && input.invoices.length && !(input.units || []).length) {
        warnings.push("Building filter given without units, so invoices could not be scoped.");
    }

    return {
        ym,
        buildingId,
        collections: {
            total: collTotal,
            count: collected.length,
            byCategory: group(collected, r => r.category || "Uncategorised", r => amt(r.amount)),
            byMode: group(collected, modeOf, r => amt(r.amount)),
            byBuilding: group(collected, r => bName(buildingOf(r)), r => amt(r.amount)),
        },
        expenses: {
            total: expTotal,
            count: exps.length,
            settled,
            unsettled: r2(expTotal - settled),
            byCategory: group(exps, e => normalizeExpenseCategory(e.category), e => amt(e.amount)),
            byBuilding: group(exps, e => bName(e.buildingId), e => amt(e.amount)),
        },
        security: {
            collected: r2(inflows.filter(r => r.category === SECURITY_IN).reduce((s, r) => s + amt(r.amount), 0)),
            refunded,
        },
        otherOutflows,
        net: r2(collTotal - expTotal - otherOutflows),
        billing: {
            invoices: invs.length,
            billed: r2(invs.reduce((s, i) => s + ownCharges(i as never), 0)),
            outstanding: r2(invs.reduce((s, i) => s + ownBalance(i as never), 0)),
        },
        warnings,
    };
}

function table(title: string, rows: Row[], total: number): string[] {
    if (!rows.length) return [`### ${title}`, "", "_None_", ""];
    const out = [`### ${title}`, "", "| | Count | Amount | Share |", "|---|---:|---:|---:|"];
    for (const r of rows) out.push(`| ${r.key} | ${r.count} | ${formatRupees(r.total)} | ${total > 0 ? Math.round((r.total / total) * 100) : 0}% |`);
    out.push("");
    return out;
}

export function monthLabel(ym: string): string {
    const [y, m] = ym.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
}

export function formatMonthlyReport(r: MonthlyReport, buildingName?: string): string {
    const L: string[] = [];
    L.push(`# Monthly report: ${monthLabel(r.ym)}${r.buildingId ? ` (${buildingName || r.buildingId})` : " (all buildings)"}`, "");
    L.push("## Summary", "");
    L.push("| | Amount |", "|---|---:|");
    L.push(`| Collected (${r.collections.count} receipts) | ${formatRupees(r.collections.total)} |`);
    L.push(`| Expenses (${r.expenses.count}) | ${formatRupees(r.expenses.total)} |`);
    if (r.otherOutflows) L.push(`| Other unlinked outflows | ${formatRupees(r.otherOutflows)} |`);
    L.push(`| **Net** | **${formatRupees(r.net)}** |`, "");
    L.push(`Billed for ${monthLabel(r.ym)}: ${formatRupees(r.billing.billed)} across ${r.billing.invoices} invoice(s); still outstanding on them: ${formatRupees(r.billing.outstanding)}.`);
    L.push(`Security deposits: ${formatRupees(r.security.collected)} collected, ${formatRupees(r.security.refunded)} refunded (excluded from net).`, "");
    L.push("## Collections", "");
    L.push(...table("By category", r.collections.byCategory, r.collections.total));
    L.push(...table("By payment mode", r.collections.byMode, r.collections.total));
    if (!r.buildingId) L.push(...table("By building", r.collections.byBuilding, r.collections.total));
    L.push("## Expenses", "");
    L.push(`Settled ${formatRupees(r.expenses.settled)}, unsettled ${formatRupees(r.expenses.unsettled)}.`, "");
    L.push(...table("By category", r.expenses.byCategory, r.expenses.total));
    if (!r.buildingId) L.push(...table("By building", r.expenses.byBuilding, r.expenses.total));
    L.push("## Checks", "");
    L.push(...(r.warnings.length ? r.warnings.map(w => `- ⚠️ ${w}`) : ["- ✅ No issues found."]), "");
    return L.join("\n");
}
