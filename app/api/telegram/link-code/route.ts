/**
 * Generate (or return the existing) Telegram link code for a user.
 *
 *   POST /api/telegram/link-code
 *   Authorization: Bearer <Firebase ID token>
 *   (the email is taken from the verified token; any request body is ignored,
 *   so there is nothing to validate)
 *
 * Idempotent — returns the same code until it is consumed by /start.
 *
 * Only the caller's own email is used. A stub users doc is created only
 * for staff callers; others get 404 when no doc exists.
 */

import { NextResponse } from "next/server";
import { getFirestore } from "firebase-admin/firestore";
import { getAdminApp } from "@/lib/serverAuth";
import { COL } from "@/lib/collections";
import { requireRole, STAFF_ROLES } from "@/lib/apiAuth";
import { generateLinkCode, getBotUsername } from "@/lib/telegram/recipients";

export const runtime = "nodejs";

export async function POST(request: Request) {
    // Any signed-in role may link their own Telegram; the email always comes
    // from the verified token, never from the request body.
    const auth = await requireRole(request, ["admin", "employee", "tenant"]);
    if ("response" in auth) return auth.response;
    const email = (auth.user.email || "").toLowerCase().trim();
    if (!email) {
        return NextResponse.json({ error: "token has no email" }, { status: 400 });
    }
    const isStaff = (STAFF_ROLES as readonly string[]).includes(auth.user.role || "");

    const botUsername = getBotUsername();
    if (!botUsername) {
        return NextResponse.json({ error: "TELEGRAM_BOT_USERNAME not configured" }, { status: 500 });
    }

    try {
        const db = getFirestore(getAdminApp());
        const snap = await db.collection(COL.users).where("email", "==", email).get();

        let userDocId: string;
        let existingCode: string | undefined;
        let linked = false;
        if (snap.empty) {
            if (!isStaff) {
                return NextResponse.json({ error: "user not found" }, { status: 404 });
            }
            // Create a stub user doc so /start can find it. This mirrors the
            // pattern in AuthContext where a user doc is created on first login.
            const ref = await db.collection(COL.users).add({
                email,
                role: "tenant",
                createdAt: new Date().toISOString(),
            });
            userDocId = ref.id;
        } else {
            const d = snap.docs[0];
            userDocId = d.id;
            const data = d.data() as { telegramLinkCode?: string; telegramChatId?: string; telegramOptIn?: boolean };
            existingCode = data.telegramLinkCode;
            linked = Boolean(data.telegramOptIn && data.telegramChatId);
        }

        if (linked) {
            return NextResponse.json({
                ok: true,
                linked: true,
                deepLink: null,
                message: "Already linked. Send /stop in the bot to unsubscribe.",
            });
        }

        const code = existingCode || generateLinkCode();
        if (!existingCode) {
            await db.collection(COL.users).doc(userDocId).update({ telegramLinkCode: code });
        }

        return NextResponse.json({
            ok: true,
            linked: false,
            code,
            deepLink: `https://t.me/${botUsername}?start=${code}`,
        });
    } catch (e) {
        console.error("[telegram/link-code] failed:", e);
        return NextResponse.json({ ok: false, error: String(e) }, { status: 500 });
    }
}
