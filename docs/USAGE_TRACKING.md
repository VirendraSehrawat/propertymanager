# Usage tracking and admin Usage view

The admin can see how each staff member uses the app: when they were last active, how many sessions, which screens they use, and how many key actions they performed.

## What is recorded
One small `usageEvents` document per event. Fields: `uid`, `email`, `role`, `type`, `tab` (screen) or `action`, `sessionId`, `at`, `device`. **No tenant names, phones or amounts.**

| Type | When |
|---|---|
| `session_start` | Signed-in employee/admin page opens |
| `tab_view` | Screen changes (repeat of the same screen within 30 s is skipped) |
| `action` | `payment_recorded`, `expense_added`, `security_collected`, `parking_collected`, `meter_reading_saved`, `meter_invoice_created` |

Add an action with `trackAction("name")` from `lib/useUsageTracking.ts`, after the save succeeds. Tracking is fire-and-forget: it never blocks or fails a real write.

## Admin view
Admin portal → **📈 Usage**: choose 7 / 30 / 90 days. The table shows last seen, active days, sessions, actions and top screens per user. Click a user for their recent timeline and action counts. Up to the latest 5000 events are loaded.

## Code
- `lib/usage.ts` — event builder, device detection, tab-view throttle.
- `lib/useUsageTracking.ts` — `useUsageTracking` hook (employee and admin pages) and `trackAction`.
- `lib/usageSummary.ts` — per-user aggregation.
- `components/admin/AdminUsageTab.tsx` — the admin tab.
- `firestore.rules` — `usageEvents`: staff create only their own events with a fixed field set; admin read/delete; no updates. Tested in `__tests__/rules.test.ts`.

## Deploying
Publish the new Firestore rules before expecting events to be saved (needs human approval). Until then writes are rejected silently.

## Not built yet
- Daily roll-up docs and a retention clean-up script (raw events are not auto-deleted; the admin can delete them).
- Tenant-portal tracking.

# Candidate employee-view improvements
Not built; pick which to build next.
1. My day summary (collections by mode, entries logged, pending follow-ups).
2. Due-today / follow-up queue with one-tap call or WhatsApp.
3. Unit quick view (tenant, rent, security, dues, last payment, meter).
4. Day-close handover: cash counted vs expected, unrecorded register entries flagged.
5. Missing-entry warnings (no payment mode, security noted but not collected, meter not entered).
6. Offline/sync indicator with queued count and retry.
7. Better search (recent, by phone/tenant/unit across tabs).
8. Admin-assigned shift tasks with done/not-done.
9. Send payment receipt to the tenant (Telegram/WhatsApp).
10. Hindi/English toggle.
