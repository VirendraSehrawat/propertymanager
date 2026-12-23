import { describe, it, expect } from "vitest";
import { buildUsageEvent, deviceKind, shouldRecordTabView, type UsageEvent } from "@/lib/usage";
import { summarizeUsage } from "@/lib/usageSummary";

describe("buildUsageEvent", () => {
    const base = { role: "employee", sessionId: "s1", device: "mobile" as const, now: new Date("2026-12-22T10:00:00Z") };

    it("builds an event with only the relevant fields", () => {
        expect(buildUsageEvent({ ...base, user: { uid: "u1", email: "e@x.com" }, type: "tab_view", tab: "daily" })).toEqual({
            uid: "u1", email: "e@x.com", role: "employee", type: "tab_view", tab: "daily",
            sessionId: "s1", at: "2026-12-22T10:00:00.000Z", device: "mobile",
        });
    });

    it("returns null without a signed-in user", () => {
        expect(buildUsageEvent({ ...base, user: null, type: "session_start" })).toBeNull();
    });
});

describe("shouldRecordTabView", () => {
    it("skips a repeat of the same tab inside the window only", () => {
        expect(shouldRecordTabView(null, "home", 1000)).toBe(true);
        expect(shouldRecordTabView({ tab: "home", at: 1000 }, "home", 5000)).toBe(false);
        expect(shouldRecordTabView({ tab: "home", at: 1000 }, "daily", 5000)).toBe(true);
        expect(shouldRecordTabView({ tab: "home", at: 1000 }, "home", 40000)).toBe(true);
    });
});

describe("deviceKind", () => {
    it("detects phones", () => {
        expect(deviceKind("Mozilla/5.0 (Linux; Android 14) Mobile")).toBe("mobile");
        expect(deviceKind("Mozilla/5.0 (Macintosh)")).toBe("desktop");
    });
});

describe("summarizeUsage", () => {
    const ev = (o: Partial<UsageEvent>): UsageEvent => ({ uid: "u1", email: "a@x.com", role: "employee", type: "tab_view", sessionId: "s1", at: "2026-12-20T05:00:00.000Z", device: "mobile", ...o });

    it("rolls events up per user", () => {
        const rows = summarizeUsage([
            ev({ type: "session_start" }),
            ev({ tab: "daily" }), ev({ tab: "daily" }), ev({ tab: "home" }),
            ev({ type: "action", action: "payment_recorded", at: "2026-12-21T05:00:00.000Z", sessionId: "s2" }),
            ev({ uid: "u2", email: "b@x.com", type: "session_start", at: "2026-12-22T05:00:00.000Z", sessionId: "s9" }),
        ]);
        expect(rows.map(r => r.uid)).toEqual(["u2", "u1"]);
        expect(rows[1]).toMatchObject({ sessions: 2, activeDays: 2, tabViews: 3, actions: 1, lastSeen: "2026-12-21T05:00:00.000Z" });
        expect(rows[1].topTabs[0]).toEqual({ tab: "daily", count: 2 });
        expect(rows[1].actionCounts).toEqual([{ action: "payment_recorded", count: 1 }]);
    });
});
