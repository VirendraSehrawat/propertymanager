/** Aggregates `usageEvents` into one row per user for the admin Usage tab. Pure. */

import type { UsageEvent } from "@/lib/usage";

export interface UserUsage {
    uid: string;
    email: string;
    role: string;
    sessions: number;
    actions: number;
    tabViews: number;
    activeDays: number;
    lastSeen: string;
    topTabs: { tab: string; count: number }[];
    actionCounts: { action: string; count: number }[];
}

const top = (counts: Map<string, number>, n: number) =>
    [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, n);

/** Newest-seen user first. `localDay` maps an ISO time to the day key used for "active days". */
export function summarizeUsage(events: UsageEvent[], localDay: (iso: string) => string = (iso) => iso.slice(0, 10)): UserUsage[] {
    const byUser = new Map<string, UsageEvent[]>();
    for (const e of events) {
        if (!e.uid) continue;
        (byUser.get(e.uid) ?? byUser.set(e.uid, []).get(e.uid)!).push(e);
    }
    const rows: UserUsage[] = [];
    for (const [uid, list] of byUser) {
        const tabs = new Map<string, number>();
        const actions = new Map<string, number>();
        const sessions = new Set<string>();
        const days = new Set<string>();
        let lastSeen = "";
        let email = "";
        let role = "";
        for (const e of list) {
            sessions.add(e.sessionId);
            days.add(localDay(e.at));
            if (e.at > lastSeen) { lastSeen = e.at; email = e.email || email; role = e.role || role; }
            if (e.type === "tab_view" && e.tab) tabs.set(e.tab, (tabs.get(e.tab) ?? 0) + 1);
            if (e.type === "action" && e.action) actions.set(e.action, (actions.get(e.action) ?? 0) + 1);
        }
        rows.push({
            uid, email, role, lastSeen,
            sessions: sessions.size,
            activeDays: days.size,
            tabViews: [...tabs.values()].reduce((s, n) => s + n, 0),
            actions: [...actions.values()].reduce((s, n) => s + n, 0),
            topTabs: top(tabs, 3).map(([tab, count]) => ({ tab, count })),
            actionCounts: top(actions, 5).map(([action, count]) => ({ action, count })),
        });
    }
    return rows.sort((a, b) => b.lastSeen.localeCompare(a.lastSeen));
}
