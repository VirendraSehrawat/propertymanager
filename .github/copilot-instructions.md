# Property Manager – shared agent instructions

Rental management web app with three roles (admin, employee, tenant). Started 2026-04; ~177 commits, mostly employee collections/ledger work.

## Stack
Next.js 16 App Router (non-standard: read `node_modules/next/dist/docs/` before coding), React 19, TypeScript 5, Firebase Auth + Firestore (+ Admin SDK), Cloudinary uploads, Telegram notifications, Tailwind 4, Vitest 4. Deployed on Vercel (`vercel.json`); CI in `.github/workflows/test.yml` (Node 22: typecheck + `test:unit`).

## Code map
- `app/admin`, `app/employee`, `app/tenant` – role portals; `app/api/{admin,notifications,telegram,uploads}` – server routes (auth via `lib/serverAuth.ts`).
- `components/{admin,employee,expenses,tenant,ui}` – tabs and dialogs (e.g. `CollectionsTab`, `MeterTab`, `DailyLedgerTab`, `UnitsTab`).
- `lib/` – pure business logic with tests: `allocation`, `payments`, `commitPaymentPlan`, `ledgerSync`, `dayClose`, `meterInvoice`, `securitySettlement`, `vacateInvoice`, `money`, `collections` (`COL` collection names).
- `scripts/` – one-off Firestore maintenance (dry-run first), `firestore.rules`, `__tests__/` (51 files).

## Source-of-truth docs (read before touching related code)
`docs/BUSINESS_RULES.md` (billing periods, meters, collections, carry-forward), `docs/DATA_MODEL.md`, `docs/ENGINEERING_BACKLOG.md` (prioritised epics A–H), `docs/IMPROVEMENT_PLAN.md`, `docs/MANAGER_ACTIONS.md`, `docs/EMPLOYEE_WORKFLOW*.md`, `docs/TELEGRAM_INTEGRATION.md`, `docs/WHATSAPP_INTEGRATION.md`, `docs/POLICE_VERIFICATION_AUTOMATION.md`, `docs/CORPORATE_TENANT_BILLING.md`.

## Domain invariants (do not break)
- An invoice carries rent for the *upcoming* period and electricity for the *ended* month (`rentPeriod`, `electricityPeriod`); one invoice per unit per month.
- Debts carry forward exactly once; payments must be idempotent and atomic (`lib/idempotency.ts`, `docs/ATOMIC_TRANSACTIONS_PLAN.md`).
- Financial records are soft-deleted with `deletedBy`/`deletedAt`; physical delete is admin-only.
- Use `lib/money.ts` helpers and `COL` constants in new code; avoid `any`.

## Rules for all agents
- Never read, print or commit `.env.local`, `serviceaccount/`, tokens, or real tenant data (names, phones, ID proofs).
- Never deploy, run non-dry-run scripts against production, send tenant messages, or move money without human approval.
- Done means: `npm run typecheck`, `npm run lint` and `npm run test:unit` pass; the full `npm test` needs the Firestore emulator.
- Commit style: `feat: ...` / `fix: ...`, small focused commits.
- Department outputs live in `workspace/<marketing|research|development|operations>/`; log decisions in `workspace/DECISIONS.md`.
