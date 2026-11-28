/**
 * The Home tab's "Today" list: what the employee should do today, built from
 * data, each item with one action. Unit items are grouped by building (in
 * walking order); round-wide items (meter round, draft readings) sit on top.
 *
 * Framework-free and side-effect-free so the rules can be unit-tested with a
 * fixed `now`. See `docs/EMPLOYEE_WORKFLOW_IMPROVEMENTS.md` §3.2.
 */

import { ownBalance } from "@/lib/balance";
import { buildMeterRound, type RoundUnit } from "@/lib/meterRound";
import { daysBetween, invoiceYm, rentDueDate, startOfDay, ymOf } from "@/lib/paymentDue";
import { followUpStatus, type FollowUp, type FollowUpPayment, type PromiseState } from "@/lib/followUp";
import { upcomingMoveOuts } from "@/lib/moveOuts";

/** Tickets open longer than this many days show up in Today. */
export const STALE_TICKET_DAYS = 3;
/** Leases ending (or notice move-outs) within this many days show up in Today. */
export const LEASE_END_DAYS = 7;

export interface TodayUnit extends RoundUnit {
    status?: string;
    tenantEmail?: string;
    tenantName?: string;
    tenantPhone?: string;
    paymentDay?: number;
    leaseEnd?: string;
    /** YYYY-MM-DD the tenant gave notice to leave (§3.8). */
    plannedMoveOut?: string;
    followUps?: FollowUp[];
}

export interface TodayInvoice {
    id: string;
    unitId?: string;
    unitNumber?: string;
    tenantEmail?: string;
    billingPeriod?: string;
    billingYm?: string;
    status?: string;
    totalAmount?: number;
    amountPaid?: number;
    masterInvoiceId?: string;
    carryForward?: number;
}

export interface TodayTicket {
    id: string;
    unitId?: string;
    unitNumber?: string;
    buildingName?: string;
    description?: string;
    status?: string;
    createdAt?: string;
}

export type TodayItem =
    | {
          kind: "rent";
          key: string;
          unitId?: string;
          unitNumber: string;
          tenantName?: string;
          tenantPhone?: string;
          /** Oldest open invoice — Record Payment waterfalls the rest. */
          invoiceId: string;
          billingPeriod: string;
          /** Corporate-grouped: settled from the master invoice in Collections. */
          corporate: boolean;
          remaining: number;
          paid: number;
          invoiceCount: number;
          /** 0 = due today, > 0 = days past the due date. */
          daysLate: number;
          /** "Contacted 2 days ago · promised Mon 3 Nov" — from the follow-up log (§3.5). */
          followUpLabel?: string;
          /** Open promise to pay: due today, or broken (date passed, still unpaid). */
          promiseState?: Extract<PromiseState, "dueToday" | "broken">;
      }
    | { kind: "ticket"; key: string; ticketId: string; unitNumber: string; description: string; status: string; ageDays: number }
    | {
          kind: "leaseEnd";
          key: string;
          unitId: string;
          unitNumber: string;
          tenantName?: string;
          /** The move-out date: the notice date when given, else the lease end. */
          leaseEnd: string;
          daysLeft: number;
          /** "notice" when the tenant said when they leave (§3.8). */
          source: "notice" | "lease";
      };

export type TodayGeneralItem =
    | { kind: "meterRound"; key: string; billingMonth: string; done: number; total: number; pending: number }
    | { kind: "drafts"; key: string; billingMonth: string; count: number };

export interface TodayGroup {
    buildingName: string;
    items: TodayItem[];
}

export interface TodayList {
    general: TodayGeneralItem[];
    groups: TodayGroup[];
    /** Total actionable items (general + unit items). */
    count: number;
    /** Tenants with rent due who promised to pay on a later date — left out of the list. */
    promisedLater: number;
}

export { invoiceYm, rentDueDate };

const byUnitNumber = (a: { unitNumber: string }, b: { unitNumber: string }) =>
    a.unitNumber.localeCompare(b.unitNumber, undefined, { numeric: true, sensitivity: "base" });
const KIND_ORDER: Record<TodayItem["kind"], number> = { rent: 0, leaseEnd: 1, ticket: 2 };
// Within a building, promises due today and broken promises come first.
const promiseRank = (i: TodayItem) => (i.kind === "rent" && i.promiseState ? 0 : 1);

export function buildTodayList(args: {
    /** Every unit (occupied and vacant) — needed to place old tenants' dues. */
    units: TodayUnit[];
    invoices: TodayInvoice[];
    activeTickets: TodayTicket[];
    buildingNames?: Record<string, string>;
    /** Ledger payment rows — a payment after a promise means it was kept. */
    payments?: FollowUpPayment[];
    now: Date;
}): TodayList {
    const { units, invoices, activeTickets, buildingNames = {}, payments = [], now } = args;
    let promisedLater = 0;
    const unitById = new Map(units.map(u => [u.id, u]));
    const buildingOf = (unitId?: string) => {
        const b = unitId ? unitById.get(unitId)?.buildingId : undefined;
        return (b && buildingNames[b]) || "Other";
    };
    const groups = new Map<string, TodayItem[]>();
    const add = (building: string, item: TodayItem) => {
        if (!groups.has(building)) groups.set(building, []);
        groups.get(building)!.push(item);
    };

    // ── Rent due: one item per unit + tenant, once the oldest open invoice is due.
    type Due = { inv: TodayInvoice; remaining: number; paid: number; due: Date };
    const dueByTenant = new Map<string, Due[]>();
    for (const inv of invoices) {
        if (inv.status !== "unpaid" && inv.status !== "pending") continue;
        const paid = Number(inv.amountPaid || 0);
        // Own balance: earlier months carried on this bill are listed on their own invoices.
        const remaining = ownBalance(inv);
        const ym = invoiceYm(inv);
        if (remaining <= 0 || !ym) continue;
        const unit = inv.unitId ? unitById.get(inv.unitId) : undefined;
        // The payment day belongs to the unit's current tenant only.
        const sameTenant = unit && (!unit.tenantEmail || !inv.tenantEmail || unit.tenantEmail.toLowerCase() === inv.tenantEmail.toLowerCase());
        const due = rentDueDate(ym, sameTenant ? unit?.paymentDay : undefined);
        if (startOfDay(due) > startOfDay(now)) continue;
        const key = `${inv.unitId || inv.unitNumber}|${(inv.tenantEmail || "").toLowerCase()}`;
        if (!dueByTenant.has(key)) dueByTenant.set(key, []);
        dueByTenant.get(key)!.push({ inv, remaining, paid, due });
    }
    for (const [key, list] of dueByTenant) {
        list.sort((a, b) => a.due.getTime() - b.due.getTime());
        const oldest = list[0].inv;
        const unit = oldest.unitId ? unitById.get(oldest.unitId) : undefined;
        const sameTenant = unit && (!unit.tenantEmail || unit.tenantEmail.toLowerCase() === (oldest.tenantEmail || "").toLowerCase());
        const followUp = sameTenant && unit ? followUpStatus(unit, payments, now) : undefined;
        // Promised for a later day: don't chase them again today.
        if (followUp?.promise?.state === "upcoming") { promisedLater++; continue; }
        const promiseState = followUp?.promise?.state === "dueToday" || followUp?.promise?.state === "broken" ? followUp.promise.state : undefined;
        add(buildingOf(oldest.unitId), {
            kind: "rent",
            key: `rent:${key}`,
            unitId: oldest.unitId,
            unitNumber: oldest.unitNumber || unit?.unitNumber || "—",
            tenantName: sameTenant ? unit?.tenantName : undefined,
            tenantPhone: sameTenant ? unit?.tenantPhone : undefined,
            invoiceId: oldest.id,
            billingPeriod: oldest.billingPeriod || "",
            corporate: !!oldest.masterInvoiceId,
            remaining: list.reduce((s, d) => s + d.remaining, 0),
            paid: list.reduce((s, d) => s + d.paid, 0),
            invoiceCount: list.length,
            daysLate: daysBetween(list[0].due, now),
            ...(followUp?.label ? { followUpLabel: followUp.label } : {}),
            ...(promiseState ? { promiseState } : {}),
        });
    }

    // ── Tickets open longer than STALE_TICKET_DAYS.
    for (const t of activeTickets) {
        if (t.status === "resolved" || !t.createdAt) continue;
        const ageDays = daysBetween(new Date(t.createdAt), now);
        if (ageDays < STALE_TICKET_DAYS) continue;
        add(t.unitId ? buildingOf(t.unitId) : t.buildingName || "Other", {
            kind: "ticket",
            key: `ticket:${t.id}`,
            ticketId: t.id,
            unitNumber: t.unitNumber || "—",
            description: t.description || "",
            status: t.status || "pending",
            ageDays,
        });
    }

    // ── Move-outs within LEASE_END_DAYS (notice given or lease ending, or already passed) on occupied units.
    for (const m of upcomingMoveOuts(units, now, LEASE_END_DAYS)) {
        add(buildingOf(m.unitId), { kind: "leaseEnd", key: `lease:${m.unitId}`, unitId: m.unitId, unitNumber: m.unitNumber, tenantName: m.tenantName, leaseEnd: m.date, daysLeft: m.daysLeft, source: m.source });
    }

    // ── Meter round for this month, and drafts waiting to become invoices.
    const billingMonth = ymOf(now);
    const occupied = units.filter(u => u.status === "occupied");
    const round = buildMeterRound(occupied, invoices, billingMonth, buildingNames);
    const pending = round.total - round.doneCount - round.draftCount;
    const general: TodayGeneralItem[] = [];
    if (pending > 0) {
        general.push({ kind: "meterRound", key: `meter:${billingMonth}`, billingMonth, done: round.doneCount + round.draftCount, total: round.total, pending });
    }
    if (round.draftCount > 0) {
        general.push({ kind: "drafts", key: `drafts:${billingMonth}`, billingMonth, count: round.draftCount });
    }

    const sortedGroups = [...groups.entries()]
        .sort(([a], [b]) => (a === "Other" ? 1 : b === "Other" ? -1 : a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" })))
        .map(([buildingName, items]) => ({
            buildingName,
            items: items.sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || promiseRank(a) - promiseRank(b) || byUnitNumber(a, b)),
        }));
    const count = general.length + sortedGroups.reduce((s, g) => s + g.items.length, 0);
    return { general, groups: sortedGroups, count, promisedLater };
}
