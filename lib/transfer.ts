/**
 * Pure helpers for the "Transfer Tenant" flow.
 *
 * Extracted from the inline logic in `app/employee/page.tsx` so that
 * decisions about how co-tenants are handled during a transfer can be
 * unit-tested without Firestore or React. The component calls these
 * builders and then forwards the plain-object results to Firestore
 * `batch.update(...)` calls.
 *
 * See `docs/BUSINESS_RULES.md` for the co-tenant transfer rule.
 */

import type { CoTenant, Unit } from "@/types";

export interface TransferInput {
    source: Unit;
    destUnitId: string;
    transferDate: string;
    /**
     * When the source unit has co-tenants, this flag decides whether
     * they stay in the old unit (true) or move with the primary tenant
     * to the new unit (false — legacy behavior).
     * Ignored when the source has no co-tenants.
     */
    coTenantsStay: boolean;
    /**
     * Index of the co-tenant to promote to primary of the source unit
     * when `coTenantsStay` is true. Clamped to the valid range.
     */
    promoteCoTenantIdx?: number;
    /** ISO timestamp used for `moveOutDate` on the history entry. */
    now: string;
    /** Destination unit — used to compose the alert message / audit note. */
    destUnitNumber: string;
}

export interface TransferPlan {
    /** Shape of the arrayUnion history entry pushed onto source.tenantHistory. */
    historyEntry: {
        tenantName: string;
        tenantEmail: string;
        tenantPhone: string;
        moveInDate: string;
        moveOutDate: string;
        securityDeposit: number;
        securityRefund: number;
        coTenants: CoTenant[];
        note: string;
    };
    /** Patch to apply to the source unit (excluding the arrayUnion). */
    sourceUpdate: Record<string, unknown>;
    /** Patch to apply to the destination unit. */
    destUpdate: Record<string, unknown>;
    /** True when the old unit stays occupied with a promoted co-tenant. */
    keepCoTenantsInSource: boolean;
    /** The co-tenant that was promoted (null when none). */
    promotedCoTenant: CoTenant | null;
}

/**
 * Build the Firestore patches for a tenant transfer.
 *
 * Behaviour:
 *   - `coTenantsStay=false` (default) → source cleared, co-tenants
 *     carried to destination (legacy behaviour).
 *   - `coTenantsStay=true` and source has co-tenants → source stays
 *     `occupied`; the chosen co-tenant is promoted into the primary
 *     fields; the remaining co-tenants stay on the source unit;
 *     destination gets `coTenants: []`.
 *   - `coTenantsStay=true` but source has no co-tenants → treated as
 *     `false` (nothing to keep behind).
 */
export function buildTransferPlan(input: TransferInput): TransferPlan {
    const { source, transferDate, now, destUnitNumber } = input;
    const sourceCoTenants = source.coTenants || [];
    const hasCoTenants = sourceCoTenants.length > 0;
    const keepCoTenantsInSource = hasCoTenants && input.coTenantsStay;

    const historyEntry = {
        tenantName: source.tenantName || "",
        tenantEmail: source.tenantEmail || "",
        tenantPhone: source.tenantPhone || "",
        moveInDate: source.moveInDate || "",
        moveOutDate: now,
        securityDeposit: Number(source.securityDeposit || 0),
        securityRefund: 0,
        coTenants: sourceCoTenants,
        note: `Transferred to ${destUnitNumber}`,
    };

    let sourceUpdate: Record<string, unknown>;
    let promotedCoTenant: CoTenant | null = null;

    if (keepCoTenantsInSource) {
        const rawIdx = Number.isFinite(input.promoteCoTenantIdx)
            ? Number(input.promoteCoTenantIdx)
            : 0;
        const idx = Math.min(Math.max(0, rawIdx), sourceCoTenants.length - 1);
        promotedCoTenant = sourceCoTenants[idx];
        const remainingCoTenants = sourceCoTenants.filter((_, i) => i !== idx);
        sourceUpdate = {
            status: "occupied",
            tenantEmail: (promotedCoTenant.email || "").toLowerCase(),
            tenantName: promotedCoTenant.name || "",
            tenantPhone: promotedCoTenant.phone || "",
            // The leaving primary's deposit goes with them to the new room; the
            // promoted co-tenant's own deposit is entered on the unit if there is one.
            securityDeposit: "",
            securityDepositDate: "",
            securityCollectedAt: "",
            parkingCharge: "",
            parkingPaidMonths: [],
            coTenants: remainingCoTenants,
        };
    } else {
        sourceUpdate = {
            status: "vacant",
            tenantEmail: "",
            tenantName: "",
            tenantPhone: "",
            moveInDate: "",
            paymentDay: "",
            securityCollectedAt: "",
            parkingCharge: "",
            parkingPaidMonths: [],
            leaseStart: "",
            leaseEnd: "",
            plannedMoveOut: "",
            noticeRecordedAt: "",
            noticeRecordedBy: "",
            readyForLet: false,
            // The deposit moves with the tenant (see destUpdate) — never left behind as well.
            securityDeposit: "",
            securityDepositDate: "",
            lastChecklistDeduction: "",
            coTenants: [],
        };
    }

    const destUpdate: Record<string, unknown> = {
        status: "occupied",
        tenantEmail: source.tenantEmail || "",
        tenantName: source.tenantName || "",
        tenantPhone: source.tenantPhone || "",
        moveInDate: transferDate,
        paymentDay: source.paymentDay || "",
        securityDeposit: source.securityDeposit || "",
        securityDepositDate: source.securityDepositDate || "",
        securityCollectedAt: source.securityCollectedAt || "",
        parkingCharge: source.parkingCharge || "",
        parkingPaidMonths: source.parkingPaidMonths || [],
        // The lease moves with the tenant.
        leaseStart: source.leaseStart || "",
        leaseEnd: source.leaseEnd || "",
        // Moving rooms isn't moving out: any notice on the old room doesn't follow.
        plannedMoveOut: "",
        // Co-tenants either stay back in the old unit or move with the primary.
        coTenants: keepCoTenantsInSource ? [] : sourceCoTenants,
    };

    return {
        historyEntry,
        sourceUpdate,
        destUpdate,
        keepCoTenantsInSource,
        promotedCoTenant,
    };
}

/**
 * Days of rent on the old unit for a transfer on `transferDate` (local
 * "YYYY-MM-DD"): from the 1st of that month — or the move-in day if later — up
 * to, not including, the transfer day; at least 1. Dates are compared as local
 * days, so a transfer on the 10th of a month lived in from the 1st is 9 days
 * (parsing "YYYY-MM-10" as UTC used to make it 10).
 */
export function transferStayDays(transferDate: string, moveInDate?: string): number {
    const [y, m, d] = transferDate.split("-").map(Number);
    const tDate = new Date(y, m - 1, d);
    const startOfMonth = new Date(y, m - 1, 1);
    let start = startOfMonth;
    if (moveInDate) {
        const plain = /^(\d{4})-(\d{2})-(\d{2})$/.exec(moveInDate);
        const at = plain ? new Date(Number(plain[1]), Number(plain[2]) - 1, Number(plain[3])) : new Date(moveInDate);
        if (!Number.isNaN(at.getTime())) {
            const moveIn = new Date(at.getFullYear(), at.getMonth(), at.getDate());
            if (moveIn > startOfMonth) start = moveIn;
        }
    }
    return Math.max(1, Math.round((tDate.getTime() - start.getTime()) / (24 * 60 * 60 * 1000)));
}
