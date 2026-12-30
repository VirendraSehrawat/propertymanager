/**
 * One invoice per unit per billing month (BUSINESS_RULES §4).
 *
 * Invoice ids are deterministic (`inv_<unit>_<MM>_<YYYY>`), so writing the
 * same id twice overwrites instead of duplicating (see lib/idempotency.ts for
 * the same idea on payments). The admin "single invoice" form also writes
 * `_rent` / `_elec` suffixed ids, which would sit beside the plain one — this
 * guard catches that: any live invoice for the unit and month, under any id
 * form, blocks a create under a different id.
 *
 * Move-in, vacate and custom invoices have their own id forms and are exempt.
 */

const MONTH_ID = /^inv_(.+)_(\d{2})_(\d{4})(?:_rent|_elec)?$/;

/** Unit and `YYYY-MM` encoded in a monthly invoice id, or null for other kinds. */
export function invoiceMonthKey(id: string): { unitId: string; month: string } | null {
    const m = MONTH_ID.exec(id);
    return m ? { unitId: m[1], month: `${m[3]}-${m[2]}` } : null;
}

interface HasId { id: string; deleted?: boolean }

/** The live monthly invoice for this unit and `YYYY-MM`, whatever its id suffix. */
export function findMonthInvoice<T extends HasId>(invoices: T[], unitId: string, month: string): T | undefined {
    return invoices.find((i) => {
        if (i.deleted) return false;
        const k = invoiceMonthKey(i.id);
        return k !== null && k.unitId === unitId && k.month === month;
    });
}

export type MonthGuard =
    | { kind: "create"; id: string }
    /** Same id already exists: the write overwrites it (the existing override flow). */
    | { kind: "reuse"; id: string }
    /** A different invoice already covers this unit and month: do not create. */
    | { kind: "duplicate"; existingId: string };

export function guardMonthInvoice<T extends HasId>(invoices: T[], unitId: string, month: string, newId: string): MonthGuard {
    const existing = findMonthInvoice(invoices, unitId, month);
    if (!existing) return { kind: "create", id: newId };
    if (existing.id === newId) return { kind: "reuse", id: newId };
    return { kind: "duplicate", existingId: existing.id };
}
