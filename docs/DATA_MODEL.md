# Data Model & Screen → Entity Map

Derived from `types/index.ts`, `lib/collections.ts`, `firestore.rules` and the
Firestore calls in `app/`, `components/`, `lib/`. Firestore has no enforced
foreign keys — relationships below are logical (ID/email references).

## 1. Entity-Relationship Diagram

```mermaid
erDiagram
    BUILDING ||--o{ UNIT : "unit.buildingId"
    TENANT   ||--o{ UNIT : "unit.tenantId (corporate)"
    UNIT     ||--o{ INVOICE : "invoice.unitId"
    UNIT     ||--o{ CHECKLIST : "checklist.unitId"
    UNIT     ||--o{ MAINTENANCE : "ticket.unitId"
    UNIT     ||--o{ APPLICATION : "application.unitId"
    TENANT   ||--o{ MASTER_INVOICE : "master.tenantId"
    MASTER_INVOICE ||--|{ INVOICE : "childInvoiceIds / invoice.masterInvoiceId"
    MASTER_INVOICE ||--o| MASTER_INVOICE : "supersedes"
    INVOICE  ||--o{ LEDGER : "ledger.invoiceId (single-unit payments)"
    INVOICE  ||--o{ LEDGER_ENTRIES : "ledgerEntries.invoiceId (master payments)"
    MASTER_INVOICE ||--o{ LEDGER_ENTRIES : "masterInvoiceId"
    INVOICE  ||--o{ DAILY_LEDGER : "dailyLedger.invoiceId (inflow)"
    EXPENSE  ||--o| DAILY_LEDGER : "expense.dailyLedgerId / dailyLedger.expenseId"
    BUILDING ||--o{ EXPENSE : "buildingId"
    BUILDING ||--o{ ALLOCATION : "buildingId (cash given to staff)"
    BUILDING ||--o{ INVENTORY : "buildingId"
    BUILDING ||--o{ DAILY_LEDGER : "buildingId"
    DAILY_LEDGER }o--|| DAY_CLOSE : "grouped by date (YYYY-MM-DD)"
    USER     ||--o{ INVOICE : "tenantEmail"
    USER     ||--o{ APPLICATION : "tenantEmail"
    USER     ||--o{ MAINTENANCE : "tenantEmail"
    USER     ||--o{ TG_MESSAGE : "chat/user"
    INVOICE  ||--o{ PAYMENT_REMINDER : "reminder sent for invoice"

    BUILDING { string id PK
        string name
        string address
        number totalUnits }
    UNIT { string id PK
        string buildingId FK
        string unitNumber
        number baseRent
        string status "vacant|occupied"
        string tenantEmail
        string tenantId FK
        number lastMeterReading
        number securityDeposit
        json coTenants
        json followUps
        json meterDraft
        json tenantHistory }
    TENANT { string id PK
        string kind "retail|corporate"
        string billingMode
        string[] unitIds
        json billingContact
        string gstin }
    INVOICE { string id PK
        string unitId FK
        string tenantEmail
        string status "unpaid|pending|paid|written-off"
        string billingYm
        number totalAmount
        number amountPaid
        number electricityCharge
        number carryForward
        string masterInvoiceId FK
        bool isCustom }
    MASTER_INVOICE { string id PK
        string tenantId FK
        string[] childInvoiceIds
        number totalAmount
        number amountPaid
        string status "unpaid|partial|paid|void"
        string supersedes FK }
    LEDGER { string id PK
        string invoiceId FK
        string tenantEmail
        number amountPaid
        number balance
        bool deleted }
    LEDGER_ENTRIES { string id PK
        string invoiceId FK
        string masterInvoiceId FK
        number amountPaid }
    DAILY_LEDGER { string id PK
        string date
        string direction "inflow|outflow"
        string category
        number amount
        string invoiceId FK
        string expenseId FK
        bool deleted }
    DAY_CLOSE { string date PK "YYYY-MM-DD"
        number expectedCash
        number countedCash }
    EXPENSE { string id PK
        string buildingId FK
        number amount
        string dailyLedgerId FK
        bool settled
        bool deleted }
    ALLOCATION { string id PK
        string buildingId FK
        number amount }
    INVENTORY { string id PK
        string buildingId FK
        number quantity
        string condition }
    CHECKLIST { string id PK
        string unitId FK
        string type "move-in|move-out"
        json rooms
        number deduction }
    MAINTENANCE { string id PK
        string unitId FK
        string tenantEmail
        string status "pending|in-progress|resolved"
        json comments }
    APPLICATION { string id PK
        string unitId FK
        string tenantEmail
        string status "pending|approved|rejected" }
    USER { string id PK "auth uid"
        string email
        string role "admin|employee|tenant"
        string telegramChatId
        bool telegramOptIn }
    CONTACT { string id PK
        string name
        string role
        string phone }
    ANNOUNCEMENT { string id PK
        string title
        string target }
    SETTINGS { string id PK "e.g. electricity rate, global config" }
    TG_MESSAGE { string id PK
        string status "outbound Telegram log" }
    PAYMENT_REMINDER { string id PK
        string invoiceId FK "server-written" }
```

> `CONTACT`, `ANNOUNCEMENT`, `SETTINGS` are standalone (no references).
> `PAYMENT_REMINDER`, `TG_MESSAGE` are written only by server routes.

## 2. Screen → Entity matrix

**R** = reads / renders (`onSnapshot`/`getDoc(s)`) **W** = creates/updates/deletes.
Child tab components that receive data via props are credited with what they
render; writes are credited to whichever file calls Firestore (or the `lib/`
helper, e.g. `commitPaymentPlan`).

### 2.1 Login / shared

| Screen | Entities |
|---|---|
| `/` (`app/page.tsx`) login & role routing | `users` R/W (creates profile on first login) |
| `AuthContext` | `users` R (role lookup) |

### 2.2 Admin (`/admin`)

| Screen / Tab | Reads | Writes |
|---|---|---|
| `app/admin/page.tsx` (loads all) | announcements, applications, buildings, contacts, dailyLedger, dayCloses, expenses, invoices, ledger, maintenance, masterInvoices, settings, units, users | – |
| Overview (`AdminOverviewTab`) | invoices, units, expenses, dailyLedger | – |
| Buildings (`AdminBuildingsTab`) | buildings, units | **buildings** |
| Building detail (`/admin/buildings/[id]`) | buildings, units, invoices | – |
| Tenants (`AdminTenantsTab`) | units, users | **units** (assign/edit tenant, vacate) |
| Corporate tenants (`/admin/tenants`) | tenants, units, buildings, masterInvoices | **tenants**, **units** (`tenantId`) |
| Tenant detail (`/admin/tenants/[id]`) | tenants, units, buildings, invoices, masterInvoices, ledger | – |
| Invoices (`AdminInvoicesTab`) | invoices, units | **invoices**, **units** (meter reading) |
| Ledger (`AdminLedgerTab`) | invoices, ledger, masterInvoices | via `commitPaymentPlan`: **ledger, invoices, masterInvoices, dailyLedger** |
| Payment lookup (`AdminPaymentLookupTab`) | units, invoices, ledger | – |
| Expenses (`AdminExpensesTab`) | expenses, dailyLedger, buildings | **expenses**, **dailyLedger** (mirrored, batch) |
| Maintenance (`AdminMaintenanceTab`) | maintenance | **maintenance** |
| Applications (`AdminApplicationsTab`) | applications, units | **applications** (approve/reject) |
| Users (`AdminUsersTab`) | users | **users** (role update/delete) |
| Contacts (`AdminContactsTab`) | contacts | **contacts** |
| Announcements (`AdminAnnouncementsTab`) | announcements | **announcements** |
| Settings (`AdminSettingsTab`) | settings | **settings** |

### 2.3 Employee (`/employee`)

`app/employee/page.tsx` subscribes to: allocations, buildings, checklists,
expenses, inventory, invoices, ledger, ledgerEntries, masterInvoices,
maintenance, units, dailyLedger, dayCloses, paymentReminders.

| Tab / Component | Reads | Writes |
|---|---|---|
| Home (`HomeTab`, `TodayCard`, `MonthCollectionsCard`) | invoices, units, dailyLedger, dayCloses, paymentReminders | – |
| Collections (`CollectionsTab`) + `SettlePaymentModal`, `SettleMasterInvoiceModal`, `LogFollowUpModal` | invoices, units, masterInvoices | via `commitPaymentPlan`: **ledger / ledgerEntries, invoices, masterInvoices, dailyLedger**; follow-ups → **units.followUps** |
| Meter (`MeterTab`) | units, invoices | **invoices** (new), **units** (`lastMeterReading`, `meterDraft`) |
| Custom / Vacate invoice modals | units, invoices | **invoices** (+ **units**, **ledger/dailyLedger** on vacate via plan) |
| Ledger (`LedgerTab`) | ledger, ledgerEntries, invoices | – (corrections via plan → **ledger**, **invoices**) |
| Daily Ledger (`DailyLedgerTab`) | dailyLedger, expenses | **dailyLedger**, **expenses** (soft delete) |
| Day Close (`DayClosePanel`) | dailyLedger, dayCloses, allocations | **dayCloses** |
| Monthly Overview (`MonthlyOverviewTab`) | invoices, dailyLedger, expenses | – |
| Units (`UnitsTab`) + `ProfileBillingForm` | units, buildings | **units** |
| Occupancy (`OccupancyTab`) | units, buildings | **units** (move-in / vacate) |
| Checklist (`ChecklistTab`) | checklists, units | **checklists** |
| Expenses (`ExpensesTab`) | expenses, allocations, dailyLedger | **expenses**, **allocations**, **dailyLedger** |
| Inventory (`InventoryTab`) | inventory | **inventory** |
| Tickets (`TicketsTab`) | maintenance | **maintenance** |

### 2.4 Tenant (`/tenant`)

| Section | Reads | Writes |
|---|---|---|
| Dashboard / invoices | units, invoices, buildings, ledger | **invoices** (submit payment proof → status `pending`) |
| Apply for vacant unit | units (vacant), applications | **applications** (create / update payment proof) |
| Maintenance | maintenance | **maintenance** (create) |
| Announcements | announcements | – |
| Settings / rates | settings | – |
| `LinkTelegramCard` | users | **users** (via `/api/telegram/link-code`) |

### 2.5 Server routes (no UI)

| Route | Reads | Writes |
|---|---|---|
| `/api/notifications/invoice-created`, `/payment-recorded` | invoices, users | tgMessages |
| `/api/notifications/payment-reminders` | invoices, units, users, paymentReminders | **paymentReminders**, tgMessages |
| `/api/telegram/link-code` | users | **users** (`telegramLinkCode`) |
| `/api/telegram/webhook` | users, invoices | **users** (opt-in/out), tgMessages |
| `/api/admin/audit-ledger` | invoices, users, ledger* | – |
| `/api/uploads/cloudinary` | – | file storage only |

## 3. Write-flow summary

- **Payment settle** (`lib/commitPaymentPlan.ts`, single atomic batch):
  `invoices` (status/amountPaid) → `ledger` *or* `ledgerEntries` (history row) →
  `masterInvoices` (if corporate) → `dailyLedger` (cash inflow).
- **Expense** (`lib/expenseWrite.ts`): `expenses` ⇄ `dailyLedger` mirrored in one batch; soft-delete cascades; blocked on closed days (`dayCloses`).
- **Meter → invoice** (`lib/meterInvoice.ts`): `units.lastMeterReading` + new `invoices` doc; carry-forward read from prior unpaid invoices.
- **Vacate** (`lib/vacateInvoice.ts`): final `invoices` doc, `units` reset + `tenantHistory`.
- **Corporate billing**: `tenants` → `units.tenantId` → child `invoices` rolled into `masterInvoices`.
