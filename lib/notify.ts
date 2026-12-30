/**
 * Fire-and-forget client-side helpers that POST to the notification
 * dispatchers. They never throw — logging failures to console only —
 * because notification delivery must not roll back the business write
 * (invoice creation, ledger settle, etc.) that just committed.
 */

import { auth } from "@/lib/firebase";

async function authHeaders(): Promise<Record<string, string>> {
    const token = await auth.currentUser?.getIdToken();
    return token ? { "content-type": "application/json", authorization: `Bearer ${token}` } : { "content-type": "application/json" };
}

export async function notifyInvoiceCreated(invoiceId: string): Promise<void> {
    try {
        await fetch("/api/notifications/invoice-created", {
            method: "POST",
            headers: await authHeaders(),
            body: JSON.stringify({ invoiceId }),
            keepalive: true,
        });
    } catch (e) {
        console.warn("[notify] invoice-created failed", e);
    }
}

export interface PaymentNotify {
    invoiceId: string;
    amount: number;
    fully: boolean;
    mode?: string;
    reference?: string;
    ledgerId?: string;
}

export async function notifyPaymentRecorded(payload: PaymentNotify): Promise<void> {
    try {
        await fetch("/api/notifications/payment-recorded", {
            method: "POST",
            headers: await authHeaders(),
            body: JSON.stringify(payload),
            keepalive: true,
        });
    } catch (e) {
        console.warn("[notify] payment-recorded failed", e);
    }
}
