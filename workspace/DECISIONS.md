# Decisions

| Date | Decision | Why |
|---|---|---|
| 2026-12-10 | Start with chief-of-staff, listing-writer, feature-dev, qa-tester | Smallest set covering marketing and development |
| 2026-12-10 | Development backlog starts with security P0s (C1, C3, B1) | `firestore.rules` still has `admin@test.com`/`employee@test.com` bypasses (lines ~117, 124, 205) and API routes are unaudited; release blockers per `docs/ENGINEERING_BACKLOG.md` |
| 2026-12-10 | Marketing and research stay light until vacancy data exists | Repo history (177 commits) is almost all collections, ledger and move-out work; no marketing features yet |
