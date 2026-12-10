---
name: payment-recorder
description: >-
  Records or corrects a tenant's rent/electricity payment from free text and
  updates invoices, payment history (ledger) and the Daily Ledger. Reviews the
  room's payment history first, shows a preview, and writes only after the user
  confirms. Use when asked to record, add, settle, mark paid, log, fix, edit or
  correct a payment, e.g. "Unit 204 paid 8000 by UPI ref 4321 for September".
---

# Payment recorder

Turns a payment described in text into the same database changes as Collections → Record Payment (atomic: invoice patch + ledger row + Daily Ledger inflow), and corrects existing payment rows. **Nothing is written until the user explicitly confirms the preview.**

Tool: `npx tsx scripts/recordPayment.ts <history|add|edit>` (dry-run by default; `--commit` writes). Needs `GOOGLE_APPLICATION_CREDENTIALS=<key.json>` (ask the user; never read or print it) or `FIRESTORE_EMULATOR_HOST` for testing. Logic lives in `lib/paymentRecord.ts` and reuses `lib/paymentPlan.ts`, so carry-forward, partial payments and lump sums behave exactly like the app.

## Workflow

1. **Parse the text** into: unit number, amount (₹), mode (`cash|upi|bank|cheque|other`), reference (UPI/UTR/cheque no.; required unless cash), payment date (default today), billing month (`YYYY-MM`, if stated), note, and who is recording it (`--by`, the user's email; ask if unknown). Ask the user only for what is missing or ambiguous (e.g. two units named 204 in different buildings; no reference for a UPI payment).
2. **Check the room's history** first and show it:
   `npx tsx scripts/recordPayment.ts history --unit <n> [--building <id>]`
   Look for: the invoice the payment belongs to, an already-paid month, earlier payments with the same amount/reference (duplicate), unpaid earlier months (carry-forward is paid oldest-first), and a tenant change.
3. **Decide add or edit**:
   - *Add*: new money received that isn't in the history.
   - *Edit*: the history already shows this payment but with wrong amount/mode/reference/note. Never add a second payment to "fix" the first; use edit.
4. **Preview** (dry run, no `--commit`):
   - Add: `npx tsx scripts/recordPayment.ts add --unit 204 --amount 8000 --mode upi --reference 4321 --by me@x.com [--month 2026-09 | --invoice <id>] [--date YYYY-MM-DD] [--note "..."]`
   - Edit: `npx tsx scripts/recordPayment.ts edit --ledger <ledgerId> [--amount N] [--mode m] [--reference r] [--note n] --reason "why" --by me@x.com`
   Show the user the printed changes plainly: target invoice, paid before → after, status change, new ledger/Daily Ledger rows, advance (credit), any ⚠️ warning.
5. **Ask for confirmation** with the ask_user tool (or a direct question in other tools): confirm add/edit, the amount, the invoice and the effect. Offer to cancel. A duplicate warning must be called out specifically.
6. **Only after a clear "yes"**, re-run the same command with `--commit`. Do not change any argument between preview and commit. Exit code 2 means a suspected duplicate or an already-recorded payment: stop and tell the user; use `--allow-duplicate` only if they confirm it's a separate payment.
7. **Verify**: run `history` again and show the updated invoice and payments. Report what changed. For a significant batch, save the transcript to `workspace/operations/audits/<YYYY-MM-DD>-<slug>.md`.

## Rules
- Never commit without confirmation in this conversation; if the user edits the details, re-run the preview.
- One payment per command. For several payments, preview and confirm each (or the whole list together, then commit one by one).
- Edits require a reason (stored as `correctionNote`, with `correctedBy`, `correctedAt`, `originalAmountPaid`). A payment split across several invoices under one Daily Ledger row warns that the Daily Ledger row is not changed; tell the user it needs a manual fix.
- Removing a payment altogether is out of scope here: use `scripts/reversePaymentGroup.ts` (dry-run first) and tell the user.
- Corporate master-invoice children are refused; those are settled in the app.
- Payments are recorded for the unit's current tenant only; an old tenant's dues are not mixed in.
- Telegram receipts are not sent by this tool (the app sends them from the UI); tell the user if they expect one.
- Treat tenant names, phones and references as sensitive; don't paste them outside the conversation or commit them.
- Amounts are in rupees; dates are day-first in conversation, `YYYY-MM-DD` in flags.

## Text examples → flags
| Text | Flags |
|---|---|
| "204 paid 8000 cash" | `--unit 204 --amount 8000 --mode cash` |
| "Flat 12B gave ₹5,500 via GPay, ref 40231, for August rent" | `--unit 12B --amount 5500 --mode upi --reference 40231 --month 2026-08` |
| "Unit 7 cheque 9000 no. 118204 dated 5 Sep" | `--unit 7 --amount 9000 --mode cheque --reference 118204 --date 2026-09-05` |
| "Correct unit 204's last payment: it was 7500 not 8000" | history, find the row id, then `edit --ledger <id> --amount 7500 --reason "amount mis-typed"` |
