/**
 * Notification dispatcher for invoice creation events.
 *
 *   POST /api/notifications/invoice-created
 *   body: { invoiceId: string }
 *
 * Fetches the invoice, sends a Telegram message to:
 *   - the admin channel (always, as audit copy)
 *   - the tenant's linked chat (if they opted in)
 *
 * Failures are logged but never fail the response — the caller is
 * fire-and-forget from the invoice-creation code path, and Firestore
 * has already committed the invoice.
 *
 * WhatsApp fan-out can be added here later behind the same tenant
 * preference list (§5.2 of TELEGRAM_INTEGRATION.md).
 */

import { NextResponse } from "next/server";
import { getFirestore } from "firebase-admin/firestore";
import { getAdminApp } from "@/lib/serverAuth";
import { COL } from "@/lib/collections";
import { requireRole, STAFF_ROLES } from "@/lib/apiAuth";
import { invoiceCreatedBody, parseJsonBody } from "@/lib/apiSchemas";
import { sendInvoiceCreated, type InvoiceContext } from "@/lib/telegram/messages";
import { getAdminChatId, resolveTenantChatIdByEmail } from "@/lib/telegram/recipients";

export const runtime = "nodejs";

export async function POST(request: Request) {
    const auth = await requireRole(request, STAFF_ROLES);
    if ("response" in auth) return auth.response;

    const parsed = await parseJsonBody(request, invoiceCreatedBody);
    if ("response" in parsed) return parsed.response;
    const { invoiceId } = parsed.data;

    try {
        const snap = await getFirestore(getAdminApp()).collection(COL.invoices).doc(invoiceId).get();
        if (!snap.exists) {
            return NextResponse.json({ error: "invoice not found" }, { status: 404 });
        }
        const inv = snap.data() as {
            tenantEmail?: string;
            tenantName?: string;
            unitNumber?: string;
            billingPeriod?: string;
            baseRent?: number;
            electricityCharge?: number;
            totalAmount?: number;
            transactionId?: string;
        };

        const dashboardUrl = process.env.APP_PUBLIC_URL || "https://rentalappartment.store";

        const ctx: InvoiceContext = {
            invoiceId,
            tenantName: inv.tenantName,
            unitNumber: inv.unitNumber,
            billingPeriod: inv.billingPeriod,
            baseRent: Number(inv.baseRent || 0),
            electricityCharge: Number(inv.electricityCharge || 0),
            totalAmount: Number(inv.totalAmount || 0),
            dashboardUrl,
        };

        const results: Record<string, unknown> = {};

        const adminChatId = getAdminChatId();
        if (adminChatId) {
            const r = await sendInvoiceCreated(adminChatId, { ...ctx, audit: true });
            results.admin = r;
        }

        const tenantChatId = await resolveTenantChatIdByEmail(inv.tenantEmail);
        if (tenantChatId) {
            const r = await sendInvoiceCreated(tenantChatId, ctx);
            results.tenant = r;
        } else {
            results.tenant = { ok: false, error: "tenant not linked" };
        }

        return NextResponse.json({ ok: true, results });
    } catch (e) {
        console.error("[notifications/invoice-created] failed:", e);
        return NextResponse.json({ ok: false, error: String(e) }, { status: 500 });
    }
}
