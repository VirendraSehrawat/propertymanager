/**
 * Upcoming move-outs (§3.8 of `docs/EMPLOYEE_WORKFLOW_IMPROVEMENTS.md`): occupied
 * units whose tenant gave notice (`plannedMoveOut`) or whose lease ends soon
 * (`leaseEnd`). A notice date wins over the lease end — it is what the tenant
 * actually said. Dates already passed stay listed (the tenant is still there).
 *
 * Feeds Home → Today (the next 7 days) and the "Coming up" card (30 days).
 * Framework-free so it can be unit-tested with a fixed `now`.
 */

import { daysBetween } from "@/lib/paymentDue";

/** The "Coming up" card looks this far ahead. */
export const COMING_UP_DAYS = 30;

export interface MoveOutUnit {
    id: string;
    unitNumber: string;
    buildingId?: string;
    status?: string;
    tenantName?: string;
    tenantEmail?: string;
    leaseEnd?: string;
    /** YYYY-MM-DD the tenant said they will leave (notice given). */
    plannedMoveOut?: string;
}

export interface UpcomingMoveOut {
    unitId: string;
    unitNumber: string;
    buildingId: string;
    tenantName?: string;
    /** YYYY-MM-DD: the notice date, else the lease end. */
    date: string;
    /** Negative when the date has passed and the tenant hasn't been removed yet. */
    daysLeft: number;
    source: "notice" | "lease";
}

/** "YYYY-MM-DD" as a local date (not UTC midnight); null when invalid. */
export function parseLocalDate(s: string | undefined): Date | null {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || "");
    if (!m) return null;
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return Number.isNaN(d.getTime()) ? null : d;
}

export function upcomingMoveOuts(units: MoveOutUnit[], now: Date, withinDays = COMING_UP_DAYS): UpcomingMoveOut[] {
    const out: UpcomingMoveOut[] = [];
    for (const u of units) {
        if (u.status !== "occupied") continue;
        const notice = parseLocalDate(u.plannedMoveOut);
        const lease = parseLocalDate(u.leaseEnd);
        const when = notice ?? lease;
        if (!when) continue;
        const daysLeft = daysBetween(now, when);
        if (daysLeft > withinDays) continue;
        out.push({
            unitId: u.id,
            unitNumber: u.unitNumber,
            buildingId: u.buildingId || "",
            tenantName: u.tenantName,
            date: (notice ? u.plannedMoveOut! : u.leaseEnd!).slice(0, 10),
            daysLeft,
            source: notice ? "notice" : "lease",
        });
    }
    return out.sort((a, b) => a.daysLeft - b.daysLeft || a.unitNumber.localeCompare(b.unitNumber, undefined, { numeric: true }));
}

/** "ends in 3d", "ends today", "ended 2d ago" / "leaves in 3d" … */
export function moveOutWhen(m: Pick<UpcomingMoveOut, "daysLeft" | "source">): string {
    const [future, today, past] = m.source === "notice" ? ["leaves", "leaves today", "was due to leave"] : ["lease ends", "lease ends today", "lease ended"];
    if (m.daysLeft === 0) return today;
    return m.daysLeft > 0 ? `${future} in ${m.daysLeft}d` : `${past} ${-m.daysLeft}d ago`;
}

/**
 * Patch for recording (or clearing, with an empty date) a tenant's notice.
 * Returns an error message instead when the date is invalid or before move-in.
 */
export function noticePatch(
    date: string,
    unit: { moveInDate?: string },
    by: string,
    now: string,
): { error: string } | { set: Record<string, string> } | { clear: true } {
    if (!date.trim()) return { clear: true };
    const d = parseLocalDate(date);
    if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: "Pick a valid move-out date." };
    const moveIn = unit.moveInDate ? new Date(unit.moveInDate) : null;
    if (moveIn && !Number.isNaN(moveIn.getTime()) && d < new Date(moveIn.getFullYear(), moveIn.getMonth(), moveIn.getDate())) {
        return { error: "The move-out date is before the tenant moved in." };
    }
    return { set: { plannedMoveOut: date, noticeRecordedAt: now, noticeRecordedBy: by } };
}
