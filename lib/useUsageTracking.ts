"use client";

import { useEffect, useRef } from "react";
import { addDoc, collection } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { COL } from "@/lib/collections";
import { buildUsageEvent, deviceKind, newSessionId, shouldRecordTabView, type UsageEventType, type UsageUser } from "@/lib/usage";

interface Ctx { user: UsageUser; role: string | null; sessionId: string }
let ctx: Ctx | null = null;

function send(type: UsageEventType, extra: { tab?: string; action?: string }) {
    if (!ctx) return;
    const event = buildUsageEvent({
        ...extra,
        type,
        user: ctx.user,
        role: ctx.role,
        sessionId: ctx.sessionId,
        device: deviceKind(typeof navigator === "undefined" ? "" : navigator.userAgent),
    });
    if (!event) return;
    // Not awaited and not routed through the save queue: tracking must never block or fail a real write.
    addDoc(collection(db, COL.usageEvents), event).catch(() => { /* best-effort */ });
}

/** Record a key action (e.g. "payment_recorded"). Safe to call anywhere; a no-op before sign-in. */
export function trackAction(action: string) {
    send("action", { action });
}

/** Records a session start once per signed-in page load, and a screen view whenever `tab` changes. */
export function useUsageTracking(user: UsageUser | null | undefined, role: string | null | undefined, tab: string) {
    const lastTab = useRef<{ tab: string; at: number } | null>(null);
    const uid = user?.uid;
    const email = user?.email;

    useEffect(() => {
        if (!uid) { ctx = null; return; }
        ctx = { user: { uid, email }, role: role ?? null, sessionId: newSessionId() };
        send("session_start", {});
        return () => { ctx = null; };
    }, [uid, email, role]);

    useEffect(() => {
        if (!uid) return;
        const now = Date.now();
        if (!shouldRecordTabView(lastTab.current, tab, now)) return;
        lastTab.current = { tab, at: now };
        send("tab_view", { tab });
    }, [uid, tab]);
}
