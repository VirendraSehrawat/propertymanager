# Field maps

Keys the auditor compares, per `--type`. Names match `types/index.ts` and the presets in `lib/imageAudit.ts`. Include only keys the image actually shows.

## meter (invoice meter photo or meter register)
| Key | Kind | Notes |
|---|---|---|
| `unitNumber` | text | Unit label on the photo/register row |
| `previousReading` | number | Prior reading |
| `currentReading` | number | Dial/display value |
| `electricityConsumed` | number | current - previous (or manual override) |

Database: `invoices` (`previousReading`, `currentReading`, `electricityConsumed`, `meterPhotoUrl`).

## invoice (printed or photographed invoice)
`unitNumber` (text), `billingPeriod` (month), `baseRent`, `electricityCharge`, `carryForward`, `totalAmount` (money). Database: `invoices`.

## payment (UPI / bank / cheque screenshot)
`amountPaid` (money), `transactionId` (text, UTR/reference), `paidAt` (date), `paymentMode` (text), `tenantName` (text). Database: `invoices` (`amountPaid`, `transactionId`, `paidAt`, `paymentScreenshotUrl`) or `ledger` rows for the invoice.

## expense (receipt/bill)
`amount` (money), `date` (date), `vendor` (text), `category` (text), `description` (text). Database: `expenses` (`receiptUrl`).

## dailyLedger (cash book page or entry photo)
`amount` (money), `date` (date), `direction` (`inflow`/`outflow`), `category` (text), `paymentReference` (text). Database: `dailyLedger`.

## Normalisation
- Money/number: strips ₹, Rs, INR, commas. Money tolerance ₹0.5, numbers exact.
- Dates: `DD/MM/YYYY`, `DD-MM-YY`, `8 Sep 2026`, ISO; compared as `YYYY-MM-DD`.
- Month: `Sep 2026`, `2026-09`, or any full date.
- Text: case/punctuation-insensitive; containment or ≥85% similarity is 🟡 "similar", otherwise 🔴.

## Extracted file example
```json
{
  "unitNumber": "204",
  "currentReading": { "value": 1250, "confidence": 0.9 },
  "previousReading": 1100,
  "electricityConsumed": null
}
```
