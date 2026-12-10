# Smoke test – 2026-12-10 (commit 55588e7)

| Check | Result |
|---|---|
| `npm run typecheck` | pass |
| `npm run lint` | pass, 0 errors, 1 warning (`<img>` in `app/tenant/page.tsx:368`) |
| `npm run test:unit` | pass, 44 files / 528 tests |
| `npm run build` | pass, 19 routes |
| `next start` page probes | `/`, `/demo`, `/admin`, `/employee`, `/tenant`, both `/help` pages and `/manifest.webmanifest` return 200; unknown path returns 404 |
| API probes (unauthenticated POST `{}`) | `uploads/cloudinary` 401, `telegram/webhook` 403, `notifications/invoice-created` 400, `notifications/payment-recorded` 400, `telegram/link-code` 400, `audit-ledger` and `payment-reminders` 405 (other method expected) |

Not run: `npm test` (needs Firestore emulator; covers `rules.test.ts`), authenticated flows (Firebase login), real Telegram/Cloudinary calls.

## Findings
1. **Backlog C3 confirmed.** Only `audit-ledger`, `cloudinary` and `payment-reminders` import `serverAuth`/`verifyIdToken`. `invoice-created`, `payment-recorded` and `telegram/link-code` have no auth check; they reject an empty body (400) rather than a missing token (401). Recommend: add token and role verification.
2. **Backlog C1 still open.** `firestore.rules` contains `admin@test.com` and `employee@test.com` bypasses.
3. **CI gap (B6).** CI runs typecheck and unit tests but not lint.

Go/no-go: build and unit suite are healthy; no-go for production until findings 1 and 2 are fixed.
