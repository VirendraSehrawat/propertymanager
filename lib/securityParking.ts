/**
 * Pure builders for collecting a tenant's security deposit and car-parking
 * charge. Each returns the unit patch and the Daily Ledger inflow row to write
 * together; the caller commits them in one batch.
 *
 *  - Security is collected once per tenancy (`securityCollectedAt` is the
 *    guard; vacating clears it for the next tenant).
 *  - Parking is optional and billed per month; a month can only be collected
 *    once (`parkingPaidMonths`).
 */

import { buildTransactionId, localDateKey, type PaymentMode } from "@/lib/payments";

export interface SecurityParkingUnit {
    id: string;
    unitNumber: string;
    buildingId?: string;
    tenantEmail?: string;
    tenantName?: string;
    securityDeposit?: number;
    securityCollectedAt?: string;
    parkingCharge?: number;
    parkingPaidMonths?: string[];
}

export interface CollectInput {
    amount: number | string;
    mode: PaymentMode;
    reference?: string;
    note?: string;
    collectedBy: string;
    now: string;
    /** Parking only: billing month as YYYY-MM. */
    month?: string;
}

export interface CollectPlan {
    errors: string[];
    unitPatch: Record<string, unknown>;
    /** Month recorded in `parkingPaidMonths` (parking only) — applied with arrayUnion by the caller. */
    parkingMonth?: string;
    ledgerRow: Record<string, unknown>;
}

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export function monthLabel(ym: string): string {
    const [y, m] = ym.split("-").map(Number);
    return new Date(y, m - 1, 1).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
}

function ledgerRow(unit: SecurityParkingUnit, category: string, description: string, amount: number, input: CollectInput, extra: Record<string, unknown>) {
    return {
        date: localDateKey(new Date(input.now)),
        direction: "inflow",
        category,
        amount,
        description,
        unitId: unit.id,
        unitNumber: unit.unitNumber,
        ...(unit.buildingId ? { buildingId: unit.buildingId } : {}),
        tenantName: unit.tenantName || "",
        tenantEmail: unit.tenantEmail || "",
        paymentMode: input.mode,
        paymentReference: input.reference?.trim() || null,
        transactionId: buildTransactionId(input.mode, input.reference),
        note: input.note?.trim() || null,
        recordedBy: input.collectedBy,
        createdBy: input.collectedBy,
        createdAt: input.now,
        ...extra,
    };
}

export function buildSecurityCollection(unit: SecurityParkingUnit, input: CollectInput): CollectPlan {
    const errors: string[] = [];
    const amount = Number(input.amount);
    if (unit.securityCollectedAt) errors.push("Security deposit has already been collected for this tenant.");
    if (!Number.isFinite(amount) || amount <= 0) errors.push("Enter a security amount more than 0.");
    return {
        errors,
        unitPatch: { securityDeposit: amount, securityDepositDate: input.now, securityCollectedAt: input.now },
        ledgerRow: ledgerRow(unit, "security-deposit", `${unit.unitNumber} · Security deposit`, amount, input, {}),
    };
}

export function buildParkingCollection(unit: SecurityParkingUnit, input: CollectInput): CollectPlan {
    const errors: string[] = [];
    const amount = Number(input.amount);
    const month = input.month || "";
    if (!Number.isFinite(amount) || amount <= 0) errors.push("Enter a parking amount more than 0.");
    if (!MONTH_RE.test(month)) errors.push("Choose the month the parking is for.");
    else if ((unit.parkingPaidMonths || []).includes(month)) errors.push(`Parking for ${monthLabel(month)} has already been collected.`);
    return {
        errors,
        unitPatch: { parkingCharge: amount },
        parkingMonth: month,
        ledgerRow: ledgerRow(unit, "parking", `${unit.unitNumber} · Parking${MONTH_RE.test(month) ? ` · ${monthLabel(month)}` : ""}`, amount, input, { billingYm: month }),
    };
}
