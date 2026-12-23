/**
 * Usage tracking: one small `usageEvents` doc per session start, screen view
 * or key action, so the admin can see how each user uses the app.
 *
 * Events carry ids and action names only, never tenant names, phones or
 * amounts. Writing is best-effort and must never block or fail a real save.
 */

export const USAGE_EVENT_TYPES = ["session_start", "tab_view", "action"] as const;
export type UsageEventType = (typeof USAGE_EVENT_TYPES)[number];

export interface UsageEvent {
    uid: string;
    email: string;
    role: string;
    type: UsageEventType;
    /** Screen name for `tab_view`, e.g. "collections". */
    tab?: string;
    /** Action name for `action`, e.g. "payment_recorded". */
    action?: string;
    sessionId: string;
    at: string;
    device: "mobile" | "desktop";
}

export interface UsageUser { uid?: string; email?: string | null }

export function newSessionId(now = Date.now(), rand = Math.random()): string {
    return `${now.toString(36)}-${Math.floor(rand * 1e9).toString(36)}`;
}

export function deviceKind(userAgent: string): "mobile" | "desktop" {
    return /Android|iPhone|iPad|iPod|Mobile/i.test(userAgent) ? "mobile" : "desktop";
}

/** Returns null when there is no signed-in user to attribute the event to. */
export function buildUsageEvent(input: {
    user: UsageUser | null | undefined;
    role: string | null | undefined;
    type: UsageEventType;
    tab?: string;
    action?: string;
    sessionId: string;
    device: "mobile" | "desktop";
    now?: Date;
}): UsageEvent | null {
    if (!input.user?.uid) return null;
    const event: UsageEvent = {
        uid: input.user.uid,
        email: input.user.email || "",
        role: input.role || "",
        type: input.type,
        sessionId: input.sessionId,
        at: (input.now ?? new Date()).toISOString(),
        device: input.device,
    };
    if (input.tab) event.tab = input.tab;
    if (input.action) event.action = input.action;
    return event;
}

/** Skips a screen view that repeats the previous one inside `windowMs` (re-renders, quick back-and-forth). */
export function shouldRecordTabView(
    last: { tab: string; at: number } | null,
    tab: string,
    now: number,
    windowMs = 30_000,
): boolean {
    return !last || last.tab !== tab || now - last.at >= windowMs;
}
