# Development backlog

Source: `docs/ENGINEERING_BACKLOG.md` (IDs kept). Owner: feature-dev, verified by qa-tester.

| Pri | ID | Item | Status |
|---|---|---|---|
| P0 | C1 | Remove `admin@test.com` / `employee@test.com` bypasses from `firestore.rules` | open |
| P0 | C3 | Server-side ID token + role check on every API route via `lib/serverAuth.ts` | open |
| P0 | B1 | Rules tests: tenant self-settle guard, role escalation (soft-delete part done in `__tests__/rules.test.ts`) | partial |
| P1 | H4 / H5 | `.env.example` verification; commit `firestore.indexes.json` | open |
| P1 | E6 | Idempotency guard on invoice generation (one per unit/month) | open |
| P1 | E2 / B2 | Lump sum split across all pending invoices + integration test | open |
| P1 | F4 | Error monitoring (Sentry) | open |
| P1 | B6 | Run lint (and emulator tests) in CI | open |
| P1 | D1 | Scheduled overdue-invoice reminders (Vercel Cron -> Telegram; builds on `payment-reminders` route) | open |
| P2 | A2 / A4 | Shrink `app/employee/page.tsx`; enable `noUncheckedIndexedAccess` (~67 errors) | open |
