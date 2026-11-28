/**
 * Detect lease dates left behind by a previous tenant.
 *
 * Before the vacate / transfer fix, removing or transferring a tenant kept
 * `leaseStart` / `leaseEnd` on the unit, and assigning the next tenant didn't
 * reset them. The new occupant then showed up on Home → Today as
 * "lease ended N days ago". Used by `scripts/clearStaleLeases.ts`.
 *
 * Only clear-cut cases are cleared; anything ambiguous is reported for a human.
 */

export interface LeaseUnit {
    status?: string;
    unitNumber?: string;
    tenantName?: string;
    moveInDate?: string;
    leaseStart?: string;
    leaseEnd?: string;
    tenantHistory?: { tenantName?: string; moveInDate?: string; moveOutDate?: string }[];
}

export type LeaseVerdict =
    | { action: "keep" }
    | { action: "clear"; reason: string }
    | { action: "review"; reason: string };

const DAY_MS = 24 * 60 * 60 * 1000;
/** Allow a lease dated one day before move-in (signed the day before, or a UTC/IST date shift). */
const SLACK_MS = DAY_MS;

/** `YYYY-MM-DD` as local midnight (how the date input stores it); anything else via Date.parse. */
export function leaseTime(s: string | undefined): number | null {
    if (!s) return null;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    const t = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() : Date.parse(s);
    return Number.isFinite(t) ? t : null;
}

function startOfDay(t: number): number {
    const d = new Date(t);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

export function classifyLease(unit: LeaseUnit): LeaseVerdict {
    const hasLease = Boolean(unit.leaseStart) || Boolean(unit.leaseEnd);
    if (!hasLease) return { action: "keep" };

    if (unit.status !== "occupied") {
        return { action: "clear", reason: `unit is ${unit.status || "not occupied"} but still has lease dates` };
    }

    // Compare whole local days: move-in is a timestamp, lease dates are plain days.
    const moveInAt = leaseTime(unit.moveInDate);
    const moveIn = moveInAt === null ? null : startOfDay(moveInAt);
    const start = leaseTime(unit.leaseStart);
    const end = leaseTime(unit.leaseEnd);
    if (moveIn === null) return { action: "review", reason: "occupied, but no move-in date to compare the lease with" };

    if (end !== null && end < moveIn - SLACK_MS) {
        return { action: "clear", reason: `lease ended ${unit.leaseEnd}, before the current tenant moved in (${unit.moveInDate})` };
    }

    if (start !== null && start < moveIn - SLACK_MS) {
        // Was someone else living here when this lease started?
        const prev = (unit.tenantHistory || []).find(h => {
            const out = leaseTime(h.moveOutDate);
            return out !== null && out > start && startOfDay(out) <= moveIn + SLACK_MS;
        });
        if (prev) {
            return {
                action: "clear",
                reason: `lease started ${unit.leaseStart}, while ${prev.tenantName || "the previous tenant"} still lived here (moved out ${prev.moveOutDate})`,
            };
        }
        return { action: "review", reason: `lease starts ${unit.leaseStart}, before move-in ${unit.moveInDate}, with no earlier tenant on record` };
    }

    return { action: "keep" };
}
