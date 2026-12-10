# Workspace

Agent-run organization for Property Manager. Agents are defined in `.github/agents/`; shared rules in `.github/copilot-instructions.md`.

| Folder | Purpose | Agents |
|---|---|---|
| `marketing/` | Listings, broadcast drafts (`drafts/`) | listing-writer |
| `research/` | Market rents, legal/compliance notes | built-in `research` (dedicated agents planned) |
| `development/` | Briefs for code work, QA reports (`qa/`) | feature-dev, qa-tester |
| `operations/` | Collections follow-up, ledger audits (`audits/`), monthly reports (`reports/`), tenant support | reporter; planned: finance-ops, tenant-support |

Skill: `auditor` (`.agents/skills/auditor`, linked into `.claude/skills/`) compares image data (meter photos, receipts, payment screenshots) with Firestore records; reports go in `operations/audits/`.

Each folder has `briefs/` and `backlog.md`. `chief-of-staff` writes briefs (`<YYYY-MM-DD>-<slug>.md`) and delegates. Log decisions in `DECISIONS.md`.

Flow: goal -> chief-of-staff brief -> specialist agent -> qa-tester / review -> human approval -> merge or send.
