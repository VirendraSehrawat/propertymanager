---
name: auditor
description: >-
  Audits database records against images. Reads a meter photo, expense receipt,
  UPI/bank payment screenshot, or register page, extracts its fields, compares
  them with the matching Firestore record, and highlights every difference.
  Use when asked to verify, audit, cross-check or reconcile an image (meter
  photo, receipt, payment screenshot, handwritten register) against invoices,
  payments, expenses or the daily ledger.
---

# Auditor

Compare what an image shows with what the database says, and report the differences. Read-only: never write to Firestore or fix records without explicit human approval.

## Inputs
- One or more images (local path or URL). Common sources: `meterPhotoUrl` on invoices, `receiptUrl` on expenses/ledger rows, `paymentScreenshotUrl` on invoices, photos in `registerpics/`.
- The record to check: a document id, or enough to find it (unit number + billing month, transaction id, date + amount).
- Document type: `meter`, `invoice`, `payment`, `expense`, or `dailyLedger`. Infer from the image if not given.

## Workflow
1. **Look at the image** (use the view tool). Write down only what is legible. Do not infer or "fix" digits.
2. **Extract** to a temp JSON file (e.g. `/tmp/audit-extracted.json`) using the field names in [references/field-maps.md](references/field-maps.md):
   - plain value for clear fields,
   - `{ "value": 1205, "confidence": 0.5 }` when unsure (below 0.7 is flagged for review),
   - `null` when the field is visible but unreadable; leave the key out if the image doesn't show it.
3. **Get the record**:
   - From Firestore (read-only): `GOOGLE_APPLICATION_CREDENTIALS=<path> npx tsx scripts/auditImageVsRecord.ts --type <type> --extracted <file> --collection <name> --id <docId>`. Ask the human for credentials; never read or print them.
   - Offline: save the record JSON and pass `--record <file>`.
   - If only a unit and month are known, look the invoice up first with a read-only query, using collection names from `lib/collections.ts`.
4. **Compare**: run the script (above) or call `auditImageAgainstRecord` from `lib/imageAudit.ts`. Add `--json` for machine-readable output. Exit code: 0 pass, 1 differences, 2 needs review, 3 error.
5. **Report** the markdown table the script prints, then add a short interpretation (below).

## Reading the result
| Icon | Meaning |
|---|---|
| 🟢 | Match (money within ₹0.5, dates and months normalised) |
| 🟡 | Close text, unreadable, low confidence, or not visible in the image: needs a human look |
| 🔴 | Mismatch, or image has a value the database lacks |

Mismatched cells are **bold**; numeric rows show the difference (`image +45 vs database`).

## Interpretation (after the table)
For each 🔴 row, give the likely cause and what to check, using the business rules in `docs/BUSINESS_RULES.md`:
- Meter: current minus previous must equal units consumed; previous reading must equal `unit.lastMeterReading` of the prior month; consider meter replacement (`meterChanged`) or manual override (`manualUnitsReason`).
- Invoice totals: rent covers the upcoming month, electricity the month just ended; `totalAmount` = rent + electricity + carry-forward (+ custom items). Check `carryForward` isn't double counted.
- Payments: compare `amountPaid` (not `totalAmount`) with the screenshot; partial payments and lump sums spread across invoices explain amount differences. Check `Σ ledger.amountPaid` for the invoice (`scripts/auditLedgerConsistency.ts`).
- Receipts: check the expense and its mirrored `dailyLedger` row (`dailyLedgerId`/`expenseId`) agree.

State the verdict (pass / review / fail), the number of differences, and the suggested correction, but do not apply it.

## Rules
- Read-only. Corrections go through the app or a dry-run script reviewed by a human (see `scripts/`).
- Treat images as sensitive (tenant names, phone numbers, bank references). Don't copy them into commits, briefs or logs; redact in the report if it will be shared.
- Never guess an unclear digit: mark it `null` or low confidence.
- Save a report for non-trivial audits to `workspace/operations/audits/<YYYY-MM-DD>-<slug>.md`.
- Amounts are in rupees; dates read day-first (DD/MM/YYYY).
