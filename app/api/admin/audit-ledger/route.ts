/**
 * Admin-only ledger consistency audit.
 *
 *   GET /api/admin/audit-ledger?tolerance=1
 *   Authorization: Bearer <firebase-id-token>
 *
 * Verifies the caller is an authenticated admin, then reads every invoice and
 * ledger row (across `ledger` + `ledgerEntries`) with the Admin SDK and returns
 * the drift report computed by the shared `computeLedgerDrift` helper.
 *
 * Read-only: never writes to Firestore. See docs/ATOMIC_TRANSACTIONS_PLAN.md §7.
 */

import { NextResponse } from "next/server";
import { getFirestore } from "firebase-admin/firestore";
import { getAdminApp, verifyAuthToken } from "@/lib/serverAuth";
import { auditQuery, parseParams } from "@/lib/apiSchemas";
import { computeLedgerDrift, type AuditInvoice, type AuditLedgerRow } from "@/lib/ledgerAudit";

export const runtime = "nodejs";

const LEDGER_COLLECTIONS = ["ledger", "ledgerEntries"] as const;

export async function GET(request: Request) {
  try {
    // 1. Authenticate.
    const user = await verifyAuthToken(request);
    if (!user) {
        return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
    }

    // 2. Authorize — must be an admin. Prefer the custom claim; fall back to the
    //    Firestore `users/<uid>.role` document.
    const app = getAdminApp();
    const db = getFirestore(app);
    let isAdmin = user.role === "admin";
    if (!isAdmin) {
        try {
            const userDoc = await db.collection("users").doc(user.uid).get();
            isAdmin = userDoc.exists && userDoc.get("role") === "admin";
        } catch {
            isAdmin = false;
        }
    }
    if (!isAdmin) {
        return NextResponse.json({ error: "forbidden — admin only" }, { status: 403 });
    }

    // 3. Parse tolerance.
    const url = new URL(request.url);
    const q = parseParams({ tolerance: url.searchParams.get("tolerance") ?? undefined }, auditQuery);
    if ("response" in q) return q.response;
    const tolerance = q.data.tolerance;

    // 4. Read ledger rows across both collections + all invoices.
    const ledgerRows: AuditLedgerRow[] = [];
    for (const col of LEDGER_COLLECTIONS) {
        const snap = await db.collection(col).get();
        for (const d of snap.docs) {
            ledgerRows.push({
                invoiceId: d.get("invoiceId"),
                amountPaid: Number(d.get("amountPaid")) || 0,
                deleted: d.get("deleted") === true,
            });
        }
    }

    const invSnap = await db.collection("invoices").get();
    const invoices: AuditInvoice[] = invSnap.docs.map((d) => ({
        id: d.id,
        unitNumber: d.get("unitNumber"),
        billingPeriod: d.get("billingPeriod"),
        status: d.get("status"),
        amountPaid: Number(d.get("amountPaid")) || 0,
        deleted: d.get("deleted") === true,
    }));

    // 5. Compute + return the report.
    const report = computeLedgerDrift(invoices, ledgerRows, tolerance);
    return NextResponse.json({ ok: true, generatedAt: new Date().toISOString(), ...report });
  } catch (e) {
    // Any failure (admin-SDK init, missing credentials, Firestore read, etc.)
    // is surfaced as JSON so the client shows a real message instead of an
    // opaque HTML 500. The most common cause in production is a missing /
    // malformed FIREBASE_SERVICE_ACCOUNT_KEY env var.
    const message = e instanceof Error ? e.message : String(e);
    console.error("[admin/audit-ledger] failed:", e);
    return NextResponse.json(
        { ok: false, error: `Audit failed: ${message}` },
        { status: 500 },
    );
  }
}
