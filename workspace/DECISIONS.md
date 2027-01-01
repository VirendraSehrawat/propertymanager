# Decisions

| Date | Decision | Why |
|---|---|---|
| 2026-12-10 | Start with chief-of-staff, listing-writer, feature-dev, qa-tester | Smallest set covering marketing and development |
| 2026-12-10 | Development backlog starts with security P0s (C1, C3, B1) | `firestore.rules` still has `admin@test.com`/`employee@test.com` bypasses (lines ~117, 124, 205) and API routes are unaudited; release blockers per `docs/ENGINEERING_BACKLOG.md` |
| 2026-12-10 | Marketing and research stay light until vacancy data exists | Repo history (177 commits) is almost all collections, ledger and move-out work; no marketing features yet |
| 2026-12-25 | Add `workspace/board.md` as the single product board; PB-01/PB-02 (unauthenticated notification and Telegram link-code routes) join C1 as P0 | Code scan found 3 API routes with no token check, and `link-code` trusts the email in the request body |
| 2026-12-30 | C1 dropped: keep `admin@test.com` / `employee@test.com` test accounts in `firestore.rules` | Owner decision: test accounts are still needed |
| 2026-12-31 | E2 closed as already built; B2 covered by an emulator test | Daily Ledger no longer takes inflows; Collections already splits a lump sum oldest-first across the tenant's open invoices. `__tests__/lumpsumLedger.test.ts` checks it end to end |
