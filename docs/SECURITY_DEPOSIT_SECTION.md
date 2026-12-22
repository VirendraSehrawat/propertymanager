# Security Deposited section (Daily Ledger)

Shows the security deposits received in the selected day/month, and makes them visible in the Daily Ledger. Available to employees and admins (both portals use `DailyLedgerTab`).

## Data sources (no schema change)
| Source | Use |
|---|---|
| `dailyLedger` inflow, `category: "security-deposit"` | Deposit collected (written by **Tenant Profile → 💰 Security & Parking → Collect security**, `lib/securityParking.ts`) |
| `dailyLedger` outflow, `category: "Security Refund"` | Deposit refunded at move-out (`lib/securitySettlement.ts`) |
| `units.securityDeposit`, `securityCollectedAt` | Per-tenancy flag: deposit is collected once |

Soft-deleted rows (`deleted: true`) are ignored.

## Behaviour
- **🔐 Security deposited** panel in Daily Ledger, above the entry list. It follows the selected date/month and building filter.
- Shows total collected, split cash / UPI-bank / mode not recorded, then one row per deposit (unit, tenant, date, mode, reference, amount). If refunds exist it shows refunded and net.
- **Show security entries only** checkbox narrows the list to deposit and refund rows. Inflow/outflow/net totals still cover the whole scope.
- **🏠 Security by apartment** (collapsed, under the panel): search any unit or tenant and see its deposit and collection date, or "noted, not collected" / "Not collected". Reads `units` directly, so it is not limited to the selected period; it follows the building filter.
- **Units tab:** each occupied apartment card shows `🔐 Security: ₹X deposited on <date>` (or "noted … not collected" / "not collected").
- Deposits already count in the day's cash/digital totals and the end-of-day close, since they are ordinary inflows.
- Net = collected − refunded in the scope. Deposits adjusted against a final bill (`security-adjustment` in `ledger`) are not included; see `securityMonthSummary` for the full monthly movement.

## Code
- `lib/securityDeposits.ts` — `summarizeSecurityDeposits`, tested in `__tests__/securityDeposits.test.ts`.
- `components/employee/SecurityDepositedSection.tsx` — the panel.
- `components/employee/SecurityByUnit.tsx` — per-apartment lookup.
- `components/employee/DailyLedgerTab.tsx` — mounts the panels and the filter.

## Acceptance criteria
1. A deposit collected via the profile form appears in the panel and as an `IN · security-deposit` row.
2. Changing date, month or building updates the panel.
3. Deleted rows never count.
4. Refunds reduce the net, not the collected total.

## Known gaps / follow-ups
- Deposits written on paper (register) but never recorded in the app do not show up. Record them with **Collect security**; a dry-run backfill script (based on `scripts/backfillDailyLedgerInflows.ts`) can be added after human review.
- Bill-adjusted deposits are not part of the panel's net.
