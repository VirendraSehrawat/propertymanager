# Product board

Owner: product owner. Last scan: 2026-12-25 (code at `ee11aee`).
Sources: code scan, `docs/ENGINEERING_BACKLOG.md` (IDs kept), `docs/USAGE_TRACKING.md`, department backlogs in `workspace/*/backlog.md`.
New items found in this scan use the `PB-` prefix.

Columns: **Backlog → Ready → In progress → Review → Done**. Priority: P0 (release blocker) · P1 · P2 · P3. Size: S (<½ day) · M (1–2 days) · L (3–5 days).

---

## Ready (P0: do these first)

| ID | Activity | Why (evidence from scan) | Acceptance criteria | Owner | Size |
|---|---|---|---|---|---|

**C1 dropped (2026-12-30):** owner wants the test accounts kept in `firestore.rules`. Do not remove them.

## Backlog: P1

| ID | Activity | Why (evidence) | Acceptance criteria | Owner | Size |
|---|---|---|---|---|---|
| E1 | Printable / shareable payment receipt | No receipt or PDF code exists; listed as roadmap in `MANAGER_ACTIONS.md` | Staff can open, print and share a receipt for any payment | feature-dev | M |
| PB-04 | Send receipt to tenant on Telegram after payment | Usage doc candidate #9; Telegram client already exists | Tenant gets amount, period, mode and balance; send failure never blocks the payment | feature-dev | S |
| D1 | Overdue reminders: finish and verify | Cron is set in `vercel.json` (daily 03:30 UTC) and the route checks `CRON_SECRET`. Still need: `CRON_SECRET` set in Vercel, reminder schedule agreed, dry-run mode | Dry-run lists who would get a message; human approves before live sends | feature-dev + ops | S |
| F4 | Error monitoring (Sentry) | No monitoring dependency in `package.json` | Client and API errors reported with no tenant PII | feature-dev | M |
| PB-05 | Usage-tracking retention clean-up | `usageEvents` never expire; admin tab caps at 5000 events (`USAGE_TRACKING.md` "Not built yet") | Script (dry-run first) deletes events older than 180 days, or daily roll-up docs | feature-dev | S |
| PB-06 | Deploy new Firestore rules for `usageEvents` | Usage writes are rejected silently until rules are published | Rules deployed after human approval; events visible in the 📈 Usage tab | human (admin) | S |

## Backlog: P2

| ID | Activity | Why (evidence) | Owner | Size |
|---|---|---|---|---|
| PB-07 | Employee "My day" summary | Usage doc candidate #1: collections by mode, entries logged, follow-ups pending | feature-dev | M |
| PB-08 | Due-today / follow-up queue with one-tap call or WhatsApp | Candidate #2; `lib/followUp.ts` and `TodayCard` already exist | feature-dev | M |
| PB-09 | Missing-entry warnings | Candidate #5: payment without mode, security noted but not collected, meter not entered | feature-dev | M |
| PB-10 | Unit quick view | Candidate #3: tenant, rent, security, dues, last payment, meter in one card | feature-dev | M |
| D6 | Lease-renewal reminders | `leaseEnd` is used for stale-lease checks only; nothing reminds before expiry | feature-dev | M |
| A2 | Shrink `app/employee/page.tsx` | Now 1,434 lines (target ~250, tab router only) | feature-dev | L |
| PB-11 | Split `CollectionsTab.tsx` | 999 lines; the most-edited money screen | feature-dev | M |
| A4 | Turn on `noUncheckedIndexedAccess` | About 67 errors scoped | feature-dev | M |
| A5 | Finish moving collection names to `COL` | `lib/collections.ts` exists; older files still use string literals | feature-dev | M |
| G1 | Service worker for offline reloads | Firestore cache and queued saves done; `public/` has no service worker | feature-dev | L |
| F3 | Audit-log viewer for soft deletes | `deletedBy` / `deletedAt` stored but not shown anywhere | feature-dev | M |
| F1 | Dashboard charts (income vs expense, occupancy, collection rate) | `lib/monthlyReport.ts` already computes the numbers | feature-dev | L |
| B3 | Tests for every API route (auth and error paths) | Only `payment-reminders` has a route test | qa-tester | M |
| H3 | Dependabot / `npm audit` in CI | No dependency scanning | feature-dev | S |
| OPS | Monthly ledger consistency audit | `scripts/auditLedgerConsistency.ts`; prior drift in `audit-ledger-drift.json` | reporter / ops | S |
| OPS | Backup restore test | `docs/BACKUP_AND_RESTORE.md`, F5 | human + ops | M |
| MKT | Listing template for vacant units | Needs vacant-unit facts from the human first | listing-writer | S |

## Backlog: P3

PB-12 Hindi/English toggle (G3) · G2 global search · C6 read-only accountant role · F6 CSV import · E4 online payment gateway (research first) · maintenance ticket SLA and escalation.

## In progress

_Nothing yet._ Move a row here with the branch name and start date.

## Review

| ID | Activity | Branch | Notes |
|---|---|---|---|
| B2 | Lump-sum emulator test (E2 closed: already built) | `feat/B2-lumpsum-emulator-test` (2026-12-31) | E2's premise was out of date: the Daily Ledger has no inflow form any more, and Collections → `buildCollectionPaymentPlan` already waterfalls carried months → selected invoice → other open invoices oldest-first → credit (unit-tested in `paymentPlan.test.ts`, `carryForwardOnce.test.ts`). New `__tests__/lumpsumLedger.test.ts` (emulator, real rules, employee): commits ₹13,000 over 3 invoices and checks stored invoices, 4 ledger rows summing to exactly 13,000, one daily inflow; part-paid case; same-key retry writes nothing twice. Typecheck, lint, test:unit green; emulator suite green. Open question: admin "approve tenant claim" passes `otherPending: []`, so a claim larger than the bill becomes credit instead of paying older months (likely intended; confirm with owner). |
| B1 | Finish rules tests | `fix/C1-rules-test-bypass` (2026-12-30) | 11 emulator tests added in `__tests__/rules.test.ts` (tenant: no self-paid, no overpay, no financial-field edits, no role change). Found real gap: tenant could rewrite a `paid` invoice back to `pending`; fixed with a one-line guard in `firestore.rules` (`resource.data.status in ['unpaid','pending']`). **Needs security review.** Report: `workspace/development/qa/B1.md`. |
| PB-01 | Add auth to the 3 unprotected API routes | `fix/PB-01-02-api-auth` (2026-12-30) | New `lib/apiAuth.ts` `requireRole` (uses `verifyAuthToken`; role from claim, else `users/<uid>.role` via Admin SDK). `invoice-created` / `payment-recorded`: 401 no token, 403 non-staff. `link-code`: 401 / 403 unknown role. Client callers (`lib/notify.ts`, `LinkTelegramCard`) now send the ID token. Tests: `__tests__/apiAuthRoutes.test.ts` (in `test:unit`). Typecheck, lint, test:unit green. |
| PB-02 | Lock down `telegram/link-code` | `fix/PB-01-02-api-auth` (2026-12-30) | Email comes from the verified token; body ignored. Stub `users` doc only for admin/employee; tenants with no doc get 404. Tests in same file. Note: tenant callers whose `users` doc has no claim/role are 403 (role lookup is by doc id = uid). |
| PB-03 | Move notification routes to the Admin SDK | current branch (2026-12-30) | `invoice-created`, `payment-recorded`, `link-code`, `telegram/webhook` and `lib/telegram/recipients.ts` now use `getFirestore(getAdminApp())` + `COL`. No `firebase/*` or `lib/firebase` import left under `app/api/`. Webhook keeps its secret-header check (Admin SDK bypasses rules). Typecheck, lint, test:unit green. |
| C4 | Validate request bodies (zod) on every API route | current branch (2026-12-30) | New `lib/apiSchemas.ts` (`parseJsonBody` / `parseParams`; 400 `{error, issues}`). Applied to invoice-created, payment-recorded, telegram webhook, audit-ledger `?tolerance`, payment-reminders `?dryRun`, cloudinary `path` field. `link-code` ignores its body by design. `zod` added to dependencies (lockfile also picked up unrelated npm optional-dep entries). Tests: `__tests__/apiValidation.test.ts` (22, in `test:unit`); `apiAuthRoutes.test.ts` mocks moved to Admin SDK. |
| H5 | Commit `firestore.indexes.json` | `fix/C1-rules-test-bypass` (2026-12-30) | `firestore.indexes.json` added (empty `indexes`) and `firebase.json` points to it. Audit of all queries: none needs a composite index (equality-only combos, or range+orderBy on the same field in `AdminUsageTab`). Add entries here if a future query mixes range/order on different fields. |
| B6 | Run lint in CI | `fix/C1-rules-test-bypass` (2026-12-30) | `Lint` step (`npm run lint`) added to `.github/workflows/test.yml` between typecheck and unit tests. Lint currently has 0 errors, 1 warning. |
| E6 | Block duplicate invoices per unit per month | `fix/C1-rules-test-bypass` (2026-12-30) | New `lib/invoiceDuplicate.ts` (`guardMonthInvoice`: create / reuse same id / duplicate). Ids were already deterministic; the gap was admin single-invoice `_rent`/`_elec` ids beside the plain one. Admin form now rejects a different-id duplicate; Meter bulk-draft skips it. Same-id override flow unchanged (idempotent). Test: `__tests__/invoiceDuplicate.test.ts` (in `test:unit`). No rules change. Typecheck, lint, test:unit green. |

## Done (recent, from git log)

| Commit | Activity |
|---|---|
| `ee11aee` | Staff usage tracking and admin 📈 Usage tab |
| `daffecf` | Security deposit summary and filter in Daily Ledger |
| `dd3068a` | Security settlement on move-out |
| `2211973` | Security and parking collection on tenant profile |
| `924e056` | Unit name sorting |
| `ee35183` / `745be6f` | Reporter agent; auditor skill |
| `15a57ee` | Carry-forward counted once |
| `022514d` / `21e6f3a` | Custom invoices with prorated rent; vacate invoice |

---

# Workflow: how a task moves to Done

Each step names who does it and what must be true before the next step.

### 1. Intake → Backlog (product owner)
1. Write the item as a row: ID, activity, why (evidence: file and line, doc, or user report), owner, size.
2. Bugs: add steps to reproduce and expected vs actual result. Never paste real tenant names, phones or ID numbers.
3. Set priority. P0 = security hole, money is wrong, or data loss.

### 2. Backlog → Ready (product owner + chief-of-staff)
A task is Ready when all of these are true:
- [ ] Acceptance criteria are written and testable.
- [ ] Related docs are linked (`docs/BUSINESS_RULES.md` for billing, meters or carry-forward; `docs/DATA_MODEL.md` for new fields).
- [ ] Money changes say how idempotency and atomic writes are kept (`lib/idempotency.ts`, `docs/ATOMIC_TRANSACTIONS_PLAN.md`).
- [ ] Any need for human approval is marked: rules deploy, production script, tenant messages.
- [ ] `chief-of-staff` wrote a brief in `workspace/<dept>/briefs/YYYY-MM-DD-<slug>.md`.

### 3. Ready → In progress (feature-dev)
1. Branch from `main`: `feat/<id>-<slug>` or `fix/<id>-<slug>`. Move the row to **In progress**.
2. Read the Next.js 16 docs in `node_modules/next/dist/docs/` before touching routes or pages.
3. Write or extend the test first for logic in `lib/`.
4. Keep changes small: `COL` constants, `lib/money.ts` helpers, no `any`, soft-delete with `deletedBy` / `deletedAt`.
5. Scripts that write data get a dry-run mode, and the dry run happens first.

### 4. In progress → Review (feature-dev → qa-tester)
- [ ] `npm run typecheck`, `npm run lint` and `npm run test:unit` pass.
- [ ] `npm test` on the emulator for rules or Firestore changes.
- [ ] qa-tester checks edge cases (partial pay, overpay, carry-forward, month boundaries, offline retry, duplicate submit) and writes `workspace/development/qa/<id>.md`.
- [ ] PR open with commits like `feat: ...` / `fix: ...`, linked to the board ID.

### 5. Review → Done (human)
1. Code review approved and CI green.
2. Human approves anything outside the app: rules deploy, env vars (for example `CRON_SECRET`), production scripts, tenant messages.
3. Merge to `main`. Vercel deploys.
4. Check it in the live app with the role that uses it (admin, employee or tenant).
5. Move the row to **Done** with the commit hash. Log any product decision in `workspace/DECISIONS.md`. Update the docs the change touched.

### 6. After release (product owner, monthly)
- Check the 📈 Usage tab: are staff using the new feature?
- Run the ledger consistency audit and the monthly report.
- Re-scan the code, update this board and re-prioritise.
