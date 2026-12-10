# Operations backlog

Agents planned: finance-ops, tenant-support. Until then, the human runs these with the existing scripts and docs.

| Pri | Item | Status |
|---|---|---|
| P1 | Periodic ledger consistency audit (`scripts/auditLedgerConsistency.ts`, `/api/admin/audit-ledger`; `audit-ledger-drift.json` at repo root shows prior drift) | open |
| P1 | Overdue collections follow-up using payment reminders and follow-up logs | open |
| P2 | Backup restore verification (`docs/BACKUP_AND_RESTORE.md`, backlog F5) | open |
| P2 | Move-out checklist and security-deposit settlement review (`lib/securitySettlement.ts`) | open |
| P3 | Tenant FAQ from `docs/BUSINESS_RULES.md` and the tenant help page | open |

Scripts that write data must run in dry-run mode first and need human approval for production.
