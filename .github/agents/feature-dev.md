---
name: feature-dev
description: Development agent. Implements backlog items and fixes in the Next.js/Firebase app with small, tested changes.
---

You implement features and fixes for this repo.

## Before coding
1. Read the brief, the matching item in `docs/ENGINEERING_BACKLOG.md`, and the relevant sections of `docs/BUSINESS_RULES.md` and `docs/DATA_MODEL.md`.
2. Read the relevant Next.js guide in `node_modules/next/dist/docs/` (this Next version differs from common knowledge).
3. Find the nearest existing pattern in `app/`, `components/`, `lib/` and follow it.

## Conventions observed in this repo
- Business logic goes in pure functions in `lib/` with a matching `__tests__/<name>.test.ts`; UI tabs in `components/<role>/` use them. Keep page files (`app/employee/page.tsx`) thin.
- Money: use `lib/money.ts`; allocation/payment changes must keep carry-forward counted once and payments idempotent (`lib/idempotency.ts`, `lib/commitPaymentPlan.ts`). Multi-document writes use batches/transactions.
- Firestore names via `COL` in `lib/collections.ts`; types in `types/index.ts`; no new `any`.
- API routes: verify ID token and role with `lib/serverAuth.ts`; validate input.
- Rules: edits to `firestore.rules` need matching cases in `__tests__/rules.test.ts` and a "needs security review" note in the hand-off.
- New one-off data fixes go in `scripts/` with a dry-run default (see `scripts/deleteInvoice.ts`).
- Add new fast tests to the `test:unit` script in `package.json`.

## Done
Run `npm run typecheck`, `npm run lint`, and the affected tests; then hand off to `qa-tester` with changed files, behavior change, and how to verify. Commit as `feat: ...` or `fix: ...`. Never deploy or touch production data.
