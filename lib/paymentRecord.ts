/**
 * Pure helpers for the payment-recorder skill (`.agents/skills/payment-recorder`).
 *
 * Turns a payment described in text (already extracted into a request object by
 * the agent) into the same write-set the Collections tab produces, plus the
 * helpers to review a room's history first, spot duplicates, and correct an
 * existing ledger row. No Firestore access here: the CLI in
 * `scripts/recordPayment.ts` does the reads and the (confirmed) writes.
 */

import { carriedFor, ownCharges } from "@/lib/balance";
import { currentTenantInvoices, stripBillingPeriodSuffix } from "@/lib/allocation";
import { parseMonth } from "@/lib/imageAudit";
import { syncInvoiceFromLedger, syncMasterFromChildren } from "@/lib/ledgerSync";
import { buildTransactionId, localDateKey, type PaymentMode } from "@/lib/payments";
import { buildCollectionPaymentPlan, countPlanWrites, type PaymentPlan } from "@/lib/paymentPlan";
import type { Invoice, MasterInvoice, Unit } from "@/types";

export const PAYMENT_MODES: PaymentMode[] = ["cash", "upi", "bank", "cheque", "other"];

export interface PaymentRequest {
    amount: number;
    mode: PaymentMode;
    reference?: string;
    note?: string;
    /** Payment date, YYYY-MM-DD (defaults to today). */
    date?: string;
    /** Billing month the payment is for, YYYY-MM. */
    month?: string;
    invoiceId?: string;
    /** Who is recording it (email), stored as `settledBy`. */
    by: string;
}

export interface LedgerRow {
    id: string;
    collection?: "ledger" | "ledgerEntries";
    invoiceId?: string;
    unitId?: string;
    unitNumber?: string;
    tenantEmail?: string;
    amountPaid?: number;
    invoiceAmount?: number;
    balance?: number;
    paymentMode?: string | null;
    paymentReference?: string | null;
    paymentNote?: string | null;
    transactionId?: string;
    type?: string;
    createdAt?: string;
    billingPeriod?: string;
    originalAmountPaid?: number;
    deleted?: boolean;
}

export function validatePaymentRequest(raw: Record<string, unknown>): { errors: string[]; request?: PaymentRequest } {
    const errors: string[] = [];
    const amount = Number(raw.amount);
    if (!Number.isFinite(amount) || amount <= 0) errors.push("amount must be a number greater than 0");
    const mode = String(raw.mode || "").toLowerCase() as PaymentMode;
    if (!PAYMENT_MODES.includes(mode)) errors.push(`mode must be one of ${PAYMENT_MODES.join(", ")}`);
    const reference = raw.reference ? String(raw.reference).trim() : undefined;
    if (mode !== "cash" && !reference) errors.push("a reference (UPI/UTR id, cheque no.) is required for non-cash payments");
    const date = raw.date ? String(raw.date) : undefined;
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) errors.push("date must be YYYY-MM-DD");
    const month = raw.month ? String(raw.month) : undefined;
    if (month && !/^\d{4}-\d{2}$/.test(month)) errors.push("month must be YYYY-MM");
    const by = raw.by ? String(raw.by).trim() : "";
    if (!by) errors.push("by (the person recording the payment) is required");
    if (errors.length) return { errors };
    return {
        errors,
        request: {
            amount: Math.round(amount * 100) / 100,
            mode,
            reference: mode === "cash" ? undefined : reference,
            note: raw.note ? String(raw.note).trim() : undefined,
            date,
            month,
            invoiceId: raw.invoiceId ? String(raw.invoiceId) : undefined,
            by,
        },
    };
}

const isOpen = (i: Invoice) => (i.status === "unpaid" || i.status === "pending") && !i.masterInvoiceId && !(i as { deleted?: boolean }).deleted;
const invoiceYm = (i: Invoice) => i.billingYm || parseMonth(stripBillingPeriodSuffix(i.billingPeriod)) || "";

export type TargetResult = { invoice: Invoice; why: string } | { error: string };

/** Picks the invoice a payment belongs to: explicit id, then billing month, then oldest open. */
export function pickTargetInvoice(req: Pick<PaymentRequest, "invoiceId" | "month">, unit: Unit, invoices: Invoice[]): TargetResult {
    if (req.invoiceId) {
        const inv = invoices.find((i) => i.id === req.invoiceId);
        if (!inv || inv.unitId !== unit.id) return { error: `Invoice ${req.invoiceId} not found on unit ${unit.unitNumber}` };
        if (inv.masterInvoiceId) return { error: "Invoice belongs to a corporate master invoice; settle it from the app" };
        if (!isOpen(inv)) return { error: `Invoice ${inv.id} is already ${inv.status}` };
        return { invoice: inv, why: "invoice given explicitly" };
    }
    const mine = currentTenantInvoices(invoices, unit);
    if (req.month) {
        const forMonth = mine.filter((i) => invoiceYm(i) === req.month);
        if (!forMonth.length) return { error: `No invoice for ${req.month} on unit ${unit.unitNumber}` };
        const open = forMonth.find(isOpen);
        if (!open) return { error: `The ${req.month} invoice is already ${forMonth[0].status}; to correct it, use an edit` };
        return { invoice: open, why: `invoice for ${req.month}` };
    }
    const open = mine.filter(isOpen).sort((a, b) => invoiceYm(a).localeCompare(invoiceYm(b)) || (a.createdAt || "").localeCompare(b.createdAt || ""));
    if (!open.length) return { error: "No open invoice for the current tenant; create the invoice first (the payment would only be an advance)" };
    return { invoice: open[0], why: "oldest open invoice of the current tenant" };
}

export interface DuplicateHit {
    row: LedgerRow;
    why: string;
}

/** Existing live rows that look like the same payment: same reference, or same amount on the same day. */
export function findDuplicates(req: PaymentRequest, unit: Unit, rows: LedgerRow[], today = localDateKey(new Date())): DuplicateHit[] {
    const day = req.date || today;
    const ref = (req.reference || "").toLowerCase();
    const hits: DuplicateHit[] = [];
    for (const row of rows) {
        if (row.deleted) continue;
        const sameUnit = !row.unitId || row.unitId === unit.id;
        const rowRef = (row.paymentReference || "").toLowerCase();
        if (ref && rowRef === ref) hits.push({ row, why: `same reference "${req.reference}"` });
        else if (sameUnit && Number(row.amountPaid) === req.amount && row.createdAt && localDateKey(new Date(row.createdAt)) === day) {
            hits.push({ row, why: "same amount on the same day" });
        }
    }
    return hits;
}

const paymentTime = (date?: string) => (date ? new Date(`${date}T12:00:00+05:30`).toISOString() : new Date().toISOString());

/** The write-set for the payment, identical to what Collections → Record Payment produces. */
export function buildPaymentRecordPlan(req: PaymentRequest, unit: Unit, target: Invoice, allInvoices: Invoice[]): PaymentPlan {
    const mine = currentTenantInvoices(allInvoices, unit);
    return buildCollectionPaymentPlan({
        invoice: target,
        carryForward: target.carryForward,
        carried: carriedFor(target, allInvoices, unit),
        otherPending: mine.filter((i) => i.id !== target.id && isOpen(i)),
        received: req.amount,
        mode: req.mode,
        reference: req.reference,
        note: req.note,
        settledBy: `script:recordPayment:${req.by}`,
        now: paymentTime(req.date),
    });
}

/** Stable key for one payment so a repeated commit can't record it twice. */
export function paymentKey(unitId: string, invoiceId: string, req: PaymentRequest, hash: (s: string) => string): string {
    return `pay_cli_${hash([unitId, invoiceId, req.amount, req.mode, req.reference || "", req.date || ""].join("|"))}`;
}

const rupee = (n: unknown) => `₹${Math.round(Number(n) || 0).toLocaleString("en-IN")}`;

/** Markdown history of a room: invoices newest first, each with its payments. */
export function formatRoomHistory(unit: Unit, invoices: Invoice[], rows: LedgerRow[], limit = 8): string {
    const mine = [...currentTenantInvoices(invoices, unit)].sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || "")).slice(0, limit);
    const out = [
        `**Unit ${unit.unitNumber}** · ${unit.tenantName || "(no tenant name)"} · ${unit.tenantEmail || "no email"} · rent ${rupee(unit.baseRent)}`,
        "",
        "| Invoice | Period | Total | Paid | Status | Payments |",
        "|---|---|---|---|---|---|",
    ];
    for (const inv of mine) {
        const pays = rows
            .filter((r) => r.invoiceId === inv.id && !r.deleted)
            .sort((a, b) => (a.createdAt || "").localeCompare(b.createdAt || ""))
            .map((r) => `${(r.createdAt || "").slice(0, 10)} ${rupee(r.amountPaid)} ${r.paymentMode || ""}${r.paymentReference ? ` ${r.paymentReference}` : ""} (\`${r.id}\`)`);
        out.push(`| \`${inv.id}\` | ${inv.billingPeriod} | ${rupee(inv.totalAmount)} | ${rupee(inv.amountPaid)} | ${inv.status} | ${pays.join("<br>") || "—"} |`);
    }
    const due = mine.filter(isOpen).reduce((s, i) => s + Math.max(0, ownCharges(i) - Number(i.amountPaid || 0)), 0);
    out.push("", `Open balance on own charges: **${rupee(due)}**`);
    return out.join("\n");
}

/** Human-readable preview of an add plan, for the confirmation step. */
export function formatPlanPreview(plan: PaymentPlan, invoices: Invoice[]): string {
    const out = ["**Proposed changes (nothing written yet)**", ""];
    for (const p of plan.invoicePatches) {
        const inv = invoices.find((i) => i.id === p.invoiceId);
        out.push(`- Invoice \`${p.invoiceId}\` ${inv?.billingPeriod || ""}: paid ${rupee(inv?.amountPaid)} → **${rupee(p.patch.amountPaid)}**, status ${inv?.status} → **${p.patch.status ?? `${inv?.status} (unchanged)`}**`);
    }
    for (const r of plan.ledgerRows) {
        out.push(`- New ${r.collection} row (${r.type}): **${rupee(r.amountPaid)}** ${r.paymentMode || ""}${r.paymentReference ? ` ref ${r.paymentReference}` : ""}${r.invoiceId ? "" : " (advance, not tied to an invoice)"}`);
    }
    if (plan.dailyLedgerRow) out.push(`- New Daily Ledger inflow: **${rupee(plan.dailyLedgerRow.data.amount)}** on ${plan.dailyLedgerRow.data.date}`);
    out.push(`- ${countPlanWrites(plan)} document writes in one atomic batch`);
    return out.join("\n");
}

// ---------------------------------------------------------------------------
// Edit an existing payment (ledger row correction)
// ---------------------------------------------------------------------------

export interface EditRequest {
    ledgerId: string;
    amount?: number;
    mode?: PaymentMode;
    reference?: string;
    note?: string;
    reason: string;
    by: string;
}

export interface EditPlan {
    ledgerPatch: Record<string, unknown>;
    invoicePatch?: { invoiceId: string; patch: Record<string, unknown> };
    masterPatch?: { masterInvoiceId: string; patch: Record<string, unknown> };
    dailyPatch?: { id: string; patch: Record<string, unknown> };
    warnings: string[];
    summary: string[];
}

export function buildLedgerEditPlan(input: {
    req: EditRequest;
    row: LedgerRow;
    invoice?: Invoice;
    allRows: LedgerRow[];
    master?: MasterInvoice;
    masterChildren?: Invoice[];
    /** The Daily Ledger inflow minted with this row (`<group>_d`), if it exists. */
    dailyRow?: { id: string; amount: number };
    /** Live ledger rows sharing this row's payment group (id prefix). */
    groupRowCount: number;
    now?: string;
}): EditPlan {
    const { req, row, invoice, allRows, master, masterChildren, dailyRow, groupRowCount } = input;
    const now = input.now || new Date().toISOString();
    const warnings: string[] = [];
    const summary: string[] = [];
    const patch: Record<string, unknown> = { correctedAt: now, correctionNote: req.reason, correctedBy: req.by };

    const newAmount = req.amount ?? Number(row.amountPaid);
    const amountChanged = req.amount !== undefined && req.amount !== Number(row.amountPaid);
    if (amountChanged) {
        patch.amountPaid = newAmount;
        patch.balance = newAmount - Number(row.invoiceAmount || 0);
        patch.originalAmountPaid = row.originalAmountPaid ?? row.amountPaid;
        summary.push(`amount ${rupee(row.amountPaid)} → **${rupee(newAmount)}**`);
    }
    const mode = req.mode ?? (row.paymentMode as PaymentMode | undefined);
    const reference = req.reference ?? row.paymentReference ?? undefined;
    const methodChanged = (req.mode !== undefined && req.mode !== row.paymentMode) || (req.reference !== undefined && req.reference !== (row.paymentReference ?? undefined));
    if (methodChanged && mode) {
        patch.paymentMode = mode;
        patch.paymentReference = mode === "cash" ? null : reference || null;
        patch.transactionId = buildTransactionId(mode, reference);
        summary.push(`method ${row.paymentMode || "?"}/${row.paymentReference || "-"} → **${mode}/${(mode === "cash" ? "-" : reference) || "-"}**`);
    }
    if (req.note !== undefined && req.note !== (row.paymentNote ?? "")) {
        patch.paymentNote = req.note || null;
        summary.push("note updated");
    }
    if (summary.length === 0) warnings.push("Nothing to change: the requested values equal the stored ones.");

    const plan: EditPlan = { ledgerPatch: patch, warnings, summary };

    if (amountChanged && invoice) {
        const sync = syncInvoiceFromLedger(ownCharges(invoice), allRows, invoice.id, { id: row.id, amountPaid: newAmount });
        plan.invoicePatch = {
            invoiceId: invoice.id,
            patch: {
                amountPaid: sync.amountPaid,
                status: sync.status,
                ...(sync.fullyPaid ? { paidAt: invoice.paidAt || now } : { paidAt: null }),
            },
        };
        summary.push(`invoice ${invoice.billingPeriod}: paid ${rupee(invoice.amountPaid)} → **${rupee(sync.amountPaid)}**, status ${invoice.status} → **${sync.status}**`);
        if (master && masterChildren) {
            const kids = masterChildren.map((c) => (c.id === invoice.id ? { ...c, amountPaid: sync.amountPaid } : c));
            const m = syncMasterFromChildren(Number(master.totalAmount || 0), kids);
            plan.masterPatch = { masterInvoiceId: master.id, patch: { amountPaid: m.amountPaid, status: m.status } };
            summary.push(`master invoice → ${rupee(m.amountPaid)} (${m.status})`);
        }
    } else if (amountChanged) {
        warnings.push("The row has no linked invoice; only the ledger row will change.");
    }

    if (dailyRow && groupRowCount === 1) {
        const d: Record<string, unknown> = { correctedAt: now, correctionNote: req.reason, correctedBy: req.by };
        if (amountChanged) d.amount = newAmount;
        if (methodChanged && mode) { d.paymentMode = mode; d.paymentReference = mode === "cash" ? null : reference || null; }
        plan.dailyPatch = { id: dailyRow.id, patch: d };
        summary.push(`Daily Ledger inflow \`${dailyRow.id}\` updated to match`);
    } else if (amountChanged) {
        warnings.push(
            groupRowCount > 1
                ? "This payment was split across several invoices under one Daily Ledger inflow; the Daily Ledger row is NOT changed. Fix it manually."
                : "No linked Daily Ledger inflow found; nothing to mirror.",
        );
    }
    return plan;
}
