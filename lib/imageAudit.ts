/**
 * Image-vs-database audit helpers.
 *
 * The auditor skill (`.agents/skills/auditor`) has the agent read an image
 * (meter photo, receipt, payment screenshot, register page) into a flat JSON
 * of fields, then compares it with a Firestore record using this module.
 * Pure functions only: no Firestore access, so they are unit-testable.
 */

export type FieldKind = "money" | "number" | "date" | "month" | "text";

export interface FieldSpec {
    key: string;
    kind: FieldKind;
    label?: string;
    /** Allowed absolute difference for money/number fields. */
    tolerance?: number;
}

export type DiffStatus =
    | "match"
    | "similar"
    | "mismatch"
    | "missing-in-image"
    | "missing-in-record"
    | "unreadable"
    | "low-confidence";

export interface FieldDiff {
    key: string;
    label: string;
    kind: FieldKind;
    image: string | null;
    record: string | null;
    status: DiffStatus;
    /** image - record for numeric kinds. */
    delta?: number;
    confidence?: number;
}

export interface AuditReport {
    docType: string;
    verdict: "pass" | "review" | "fail";
    diffs: FieldDiff[];
    counts: Record<DiffStatus, number>;
}

/** A value read from an image: plain, `null` when unreadable, or with confidence (0-1). */
export type ExtractedValue = string | number | null | { value: string | number | null; confidence?: number };

export const LOW_CONFIDENCE = 0.7;

/** Fields we know how to compare per document type (names match `types/index.ts`). */
export const PRESETS: Record<string, FieldSpec[]> = {
    meter: [
        { key: "unitNumber", kind: "text", label: "Unit" },
        { key: "previousReading", kind: "number", label: "Previous reading" },
        { key: "currentReading", kind: "number", label: "Current reading" },
        { key: "electricityConsumed", kind: "number", label: "Units consumed" },
    ],
    invoice: [
        { key: "unitNumber", kind: "text", label: "Unit" },
        { key: "billingPeriod", kind: "month", label: "Billing month" },
        { key: "baseRent", kind: "money", label: "Base rent" },
        { key: "electricityCharge", kind: "money", label: "Electricity charge" },
        { key: "carryForward", kind: "money", label: "Carry forward" },
        { key: "totalAmount", kind: "money", label: "Total" },
    ],
    payment: [
        { key: "amountPaid", kind: "money", label: "Amount paid" },
        { key: "transactionId", kind: "text", label: "Transaction / UTR id" },
        { key: "paidAt", kind: "date", label: "Paid on" },
        { key: "paymentMode", kind: "text", label: "Payment mode" },
        { key: "tenantName", kind: "text", label: "Tenant" },
    ],
    expense: [
        { key: "amount", kind: "money", label: "Amount" },
        { key: "date", kind: "date", label: "Date" },
        { key: "vendor", kind: "text", label: "Vendor" },
        { key: "category", kind: "text", label: "Category" },
        { key: "description", kind: "text", label: "Description" },
    ],
    dailyLedger: [
        { key: "amount", kind: "money", label: "Amount" },
        { key: "date", kind: "date", label: "Date" },
        { key: "direction", kind: "text", label: "Direction" },
        { key: "category", kind: "text", label: "Category" },
        { key: "paymentReference", kind: "text", label: "Reference" },
    ],
};

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const DEFAULT_MONEY_TOLERANCE = 0.5;

function unwrap(v: ExtractedValue | undefined): { value: string | number | null; confidence?: number } {
    if (v && typeof v === "object") return { value: v.value ?? null, confidence: v.confidence };
    return { value: v ?? null };
}

export function parseNumber(raw: string | number): number | null {
    if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
    const cleaned = raw.replace(/₹|rs\.?|inr/gi, "").replace(/[,\s]/g, "");
    if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return null;
    return Number(cleaned);
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Normalises to YYYY-MM-DD. Slash/dash dates are read day-first (Indian convention). */
export function parseDate(raw: string | number): string | null {
    const s = String(raw).trim();
    let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/);
    if (m) {
        const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
        return `${y}-${pad(Number(m[2]))}-${pad(Number(m[1]))}`;
    }
    m = s.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3})[A-Za-z]*\.?,?\s+(\d{4})$/);
    if (m) {
        const mi = MONTHS.indexOf(m[2].toLowerCase());
        if (mi >= 0) return `${m[3]}-${pad(mi + 1)}-${pad(Number(m[1]))}`;
    }
    return null;
}

/** Normalises to YYYY-MM from "2026-09", "Sep 2026", "September 2026", or a full date. */
export function parseMonth(raw: string | number): string | null {
    const s = String(raw).trim();
    let m = s.match(/^(\d{4})-(\d{2})$/);
    if (m) return s;
    m = s.match(/^([A-Za-z]{3})[A-Za-z]*\.?,?\s+(\d{4})$/);
    if (m) {
        const mi = MONTHS.indexOf(m[1].toLowerCase());
        if (mi >= 0) return `${m[2]}-${pad(mi + 1)}`;
    }
    const d = parseDate(s);
    return d ? d.slice(0, 7) : null;
}

export function normalizeText(raw: string | number): string {
    return String(raw)
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s]/gu, " ")
        .replace(/\s+/g, " ")
        .trim();
}

function editDistance(a: string, b: string): number {
    const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)] as number[]);
    for (let j = 1; j <= b.length; j++) dp[0][j] = j;
    for (let i = 1; i <= a.length; i++) {
        for (let j = 1; j <= b.length; j++) {
            dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        }
    }
    return dp[a.length][b.length];
}

function similarity(a: string, b: string): number {
    const max = Math.max(a.length, b.length);
    return max === 0 ? 1 : 1 - editDistance(a, b) / max;
}

function normalize(kind: FieldKind, raw: string | number): string | number | null {
    switch (kind) {
        case "money":
        case "number":
            return parseNumber(raw);
        case "date":
            return parseDate(raw);
        case "month":
            return parseMonth(raw);
        default:
            return normalizeText(raw);
    }
}

export function compareField(spec: FieldSpec, imageRaw: ExtractedValue | undefined, recordRaw: unknown): FieldDiff {
    const label = spec.label ?? spec.key;
    const img = unwrap(imageRaw);
    const recVal = recordRaw === undefined || recordRaw === null || recordRaw === "" ? null : (recordRaw as string | number);
    const base = {
        key: spec.key,
        label,
        kind: spec.kind,
        image: img.value === null ? null : String(img.value),
        record: recVal === null ? null : String(recVal),
        confidence: img.confidence,
    };

    if (img.value === null && recVal === null) return { ...base, status: "match" };
    if (img.value === null) {
        return { ...base, status: imageRaw === undefined ? "missing-in-image" : "unreadable" };
    }
    if (recVal === null) return { ...base, status: "missing-in-record" };

    const a = normalize(spec.kind, img.value);
    const b = normalize(spec.kind, recVal);
    if (a === null) return { ...base, status: "unreadable" };
    if (b === null) return { ...base, status: "mismatch" };

    let status: DiffStatus;
    let delta: number | undefined;
    if (spec.kind === "money" || spec.kind === "number") {
        delta = Math.round(((a as number) - (b as number)) * 100) / 100;
        const tol = spec.tolerance ?? (spec.kind === "money" ? DEFAULT_MONEY_TOLERANCE : 0);
        status = Math.abs(delta) <= tol ? "match" : "mismatch";
    } else if (a === b) {
        status = "match";
    } else if (spec.kind === "text") {
        const x = a as string;
        const y = b as string;
        status = x.includes(y) || y.includes(x) || similarity(x, y) >= 0.85 ? "similar" : "mismatch";
    } else {
        status = "mismatch";
    }

    // A match read with low confidence still needs a human glance.
    if ((status === "match" || status === "similar") && img.confidence !== undefined && img.confidence < LOW_CONFIDENCE) {
        status = "low-confidence";
    }
    return { ...base, status, delta };
}

/** Compares extracted image fields with a record using the specs for `docType`. */
export function auditImageAgainstRecord(
    docType: string,
    extracted: Record<string, ExtractedValue>,
    record: Record<string, unknown>,
    specs: FieldSpec[] = PRESETS[docType] ?? [],
): AuditReport {
    // Only audit fields the image was asked about; absent keys are skipped, not flagged.
    const active = specs.filter((s) => s.key in extracted);
    const diffs = active.map((s) => compareField(s, extracted[s.key], record[s.key]));
    const counts = {
        match: 0, similar: 0, mismatch: 0, "missing-in-image": 0, "missing-in-record": 0, unreadable: 0, "low-confidence": 0,
    } as Record<DiffStatus, number>;
    for (const d of diffs) counts[d.status]++;
    const verdict = counts.mismatch > 0 || counts["missing-in-record"] > 0
        ? "fail"
        : counts.similar + counts.unreadable + counts["low-confidence"] + counts["missing-in-image"] > 0 ? "review" : "pass";
    return { docType, verdict, diffs, counts };
}

const ICON: Record<DiffStatus, string> = {
    match: "🟢",
    similar: "🟡",
    mismatch: "🔴",
    "missing-in-image": "⚪",
    "missing-in-record": "🔴",
    unreadable: "🟡",
    "low-confidence": "🟡",
};

/** Markdown table with differences first and bold on every non-matching cell. */
export function formatReport(report: AuditReport): string {
    const rank = (s: DiffStatus) => (s === "match" ? 1 : 0);
    const rows = [...report.diffs].sort((x, y) => rank(x.status) - rank(y.status));
    const out = [
        `**Audit: ${report.docType} – ${report.verdict.toUpperCase()}** ` +
            `(${report.counts.mismatch + report.counts["missing-in-record"]} differences, ` +
            `${report.counts.similar + report.counts.unreadable + report.counts["low-confidence"] + report.counts["missing-in-image"]} to review, ` +
            `${report.counts.match} matching)`,
        "",
        "| | Field | Image | Database | Note |",
        "|---|---|---|---|---|",
    ];
    for (const d of rows) {
        const bad = d.status !== "match";
        const wrap = (v: string | null) => (v === null ? "—" : bad ? `**${v}**` : v);
        let note = "";
        if (d.delta !== undefined && d.status === "mismatch") note = `image ${d.delta > 0 ? "+" : ""}${d.delta} vs database`;
        else if (d.status === "similar") note = "close text match";
        else if (d.status === "unreadable") note = "image value not legible";
        else if (d.status === "missing-in-image") note = "not visible in image";
        else if (d.status === "missing-in-record") note = "image has it, database does not";
        else if (d.status === "low-confidence") note = `low confidence (${d.confidence})`;
        out.push(`| ${ICON[d.status]} | ${d.label} | ${wrap(d.image)} | ${wrap(d.record)} | ${note} |`);
    }
    return out.join("\n");
}
