/**
 * Register of tenants who have left, built from each unit's `tenantHistory`
 * (written on Remove Tenant and Transfer). Used by the Units tab record and by
 * the Assign modal so a returning tenant can be picked instead of retyped.
 */
import type { TenantHistoryEntry } from "@/types";

export interface FormerTenant {
    key: string;
    name: string;
    email: string;
    phone: string;
    lastUnitNumber: string;
    lastMoveIn: string;
    lastMoveOut: string;
    lastDeposit: number;
    stays: number;
}

interface UnitLike {
    unitNumber?: string;
    status?: string;
    tenantName?: string;
    tenantEmail?: string;
    tenantPhone?: string;
    tenantHistory?: Partial<TenantHistoryEntry>[];
}

const digits = (s?: string) => (s || "").replace(/\D/g, "").slice(-10);
export const identity = (e: { tenantEmail?: string; tenantPhone?: string; tenantName?: string }) =>
    (e.tenantEmail || "").trim().toLowerCase() || digits(e.tenantPhone) || (e.tenantName || "").trim().toLowerCase();

/** One row per person (matched by email, else phone, else name), newest move-out first; people living in a unit now are left out. */
export function formerTenants(units: UnitLike[]): FormerTenant[] {
    const current = new Set(
        units.filter(u => u.status === "occupied").map(identity).filter(Boolean),
    );
    const byKey = new Map<string, FormerTenant>();
    for (const u of units) {
        for (const h of u.tenantHistory || []) {
            const key = identity(h);
            if (!key || current.has(key)) continue;
            const out = h.moveOutDate || "";
            const prev = byKey.get(key);
            const newer = !prev || out > prev.lastMoveOut;
            byKey.set(key, {
                key,
                name: newer ? h.tenantName || prev?.name || "" : prev!.name || h.tenantName || "",
                email: newer ? h.tenantEmail || prev?.email || "" : prev!.email || h.tenantEmail || "",
                phone: newer ? h.tenantPhone || prev?.phone || "" : prev!.phone || h.tenantPhone || "",
                lastUnitNumber: newer ? u.unitNumber || "" : prev!.lastUnitNumber,
                lastMoveIn: newer ? h.moveInDate || "" : prev!.lastMoveIn,
                lastMoveOut: newer ? out : prev!.lastMoveOut,
                lastDeposit: newer ? Number(h.securityDeposit) || 0 : prev!.lastDeposit,
                stays: (prev?.stays || 0) + 1,
            });
        }
    }
    return [...byKey.values()].sort((a, b) => b.lastMoveOut.localeCompare(a.lastMoveOut));
}

export function matchesFormerTenant(t: FormerTenant, q: string): boolean {
    const s = q.toLowerCase().trim();
    if (!s) return true;
    return t.name.toLowerCase().includes(s) || t.email.toLowerCase().includes(s) || t.phone.includes(s) || t.lastUnitNumber.toLowerCase().includes(s);
}

export interface FormerTenantEdit { name: string; phone: string; email: string }

/** `tenantHistory` rewrites (per unit) that apply a name/phone/email edit to every past stay of one former tenant. */
export function formerTenantEditUpdates(
    units: (UnitLike & { id: string })[],
    key: string,
    edit: FormerTenantEdit,
): { unitId: string; tenantHistory: Partial<TenantHistoryEntry>[] }[] {
    const out: { unitId: string; tenantHistory: Partial<TenantHistoryEntry>[] }[] = [];
    for (const u of units) {
        const hist = u.tenantHistory || [];
        if (!hist.some(h => identity(h) === key)) continue;
        out.push({
            unitId: u.id,
            tenantHistory: hist.map(h => identity(h) === key
                ? { ...h, tenantName: edit.name.trim(), tenantPhone: edit.phone.trim(), tenantEmail: edit.email.trim().toLowerCase() }
                : h),
        });
    }
    return out;
}
