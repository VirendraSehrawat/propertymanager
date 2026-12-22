/**
 * Security deposits seen through the Daily Ledger: inflows with category
 * `security-deposit` (collected) and outflows `Security Refund` (returned).
 * Pure helpers for the "Security deposited" section of the Daily Ledger tab.
 */

export const SECURITY_DEPOSIT_CATEGORY = "security-deposit";
export const SECURITY_REFUND_CATEGORY = "Security Refund";

export interface SecurityLedgerEntry {
    id?: string;
    date?: string;
    direction?: string;
    category?: string;
    amount?: number;
    unitId?: string;
    unitNumber?: string;
    tenantName?: string;
    buildingId?: string;
    paymentMode?: string;
    paymentReference?: string | null;
    deleted?: boolean;
}

export const isSecurityDepositEntry = (e: SecurityLedgerEntry): boolean =>
    !e.deleted && e.direction === "inflow" && e.category === SECURITY_DEPOSIT_CATEGORY;

export const isSecurityRefundEntry = (e: SecurityLedgerEntry): boolean =>
    !e.deleted && e.direction === "outflow" && e.category === SECURITY_REFUND_CATEGORY;

export interface SecurityDepositSummary<T extends SecurityLedgerEntry> {
    deposits: T[];
    collected: number;
    refunded: number;
    /** Collected minus refunded in the scope; bill adjustments are not included. */
    net: number;
    byMode: { cash: number; digital: number; unspecified: number };
}

/** Deposits and refunds among `entries` (already scoped by date/building), newest first. */
export function summarizeSecurityDeposits<T extends SecurityLedgerEntry>(entries: T[]): SecurityDepositSummary<T> {
    const deposits = entries
        .filter(isSecurityDepositEntry)
        .sort((a, b) => (b.date || "").localeCompare(a.date || "") || (a.unitNumber || "").localeCompare(b.unitNumber || ""));
    const amount = (e: T) => Number(e.amount) || 0;
    const collected = deposits.reduce((s, e) => s + amount(e), 0);
    const refunded = entries.filter(isSecurityRefundEntry).reduce((s, e) => s + amount(e), 0);
    const byMode = { cash: 0, digital: 0, unspecified: 0 };
    for (const e of deposits) {
        if (!e.paymentMode) byMode.unspecified += amount(e);
        else if (e.paymentMode === "cash") byMode.cash += amount(e);
        else byMode.digital += amount(e);
    }
    return { deposits, collected, refunded, net: collected - refunded, byMode };
}
