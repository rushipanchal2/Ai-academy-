# Architecture decision records

One file per decision: `docs/adr/NNNN-kebab-title.md`. Write one when a choice is expensive to reverse, rejects an
obvious alternative, or changes a principle on the [overview](../architecture/overview.md). Superseding an ADR means a
new ADR plus a "Superseded by" line in the old one; never rewrite history.

| # | Decision | Status |
|---|---|---|
| [0001](0001-microservices.md) | Microservices on a shared Supabase Postgres (schema + role per service, outbox, HMAC) | accepted 2026-12-18 |
| [0002](0002-llm-hub.md) | In-house LLM hub instead of LiteLLM or Bifrost | accepted (#11; accounts + key store #23) |
| [0003](0003-agents-worker.md) | Agents worker on pg-boss; review gate enforced in Postgres | accepted (PR #17) |
| [0004](0004-free-arm-host-edge-proxy.md) | Free Oracle Arm VM as service host, one edge proxy per host, Beszel + Uptime Kuma | accepted (#18, 2026-12-19); host parked 2026-12-20 |
| [0005](0005-exam-engine.md) | Exam rules in Postgres RPCs; stateless LLM grading worker; assignments = untimed exams | accepted (Phase 4 PR, 2026-12-19) |
| [0006](0006-certificates.md) | Certificates/XP in Postgres RPCs; stateless service renders PDFs and signs Open Badges 3.0 VC-JWTs | accepted (Phase 5 PR, 2026-12-20) |
| [0007](0007-referrals-ledger.md) | Referral money in an append-only ledger; commission accrued by a trigger on billing fulfilment; TDS at payout; manual four-eyes payouts | accepted (Phase 6 PR, 2026-12-20) |
| [0008](0008-postgres-rate-limiting.md) | Rate limiting in Postgres (GCRA) at the PostgREST pre-request hook and in web; no Redis | accepted (Phase 7 PR, 2026-12-20) |
| [0009](0009-single-environment.md) | One environment with health-gated deploys, automatic web rollback and a Rollback workflow | accepted (Rishi, 2026-12-20) |

## Decisions recorded elsewhere (candidates for ADRs)
| Decision | Where today |
|---|---|
| VitePress for these docs | [Keeping docs current](../contributing/docs.md#why-vitepress) |
| Tag + generated release notes (not release-please) | [GitHub automation](../github.md) |
| Billing as a service that can also run embedded in `web` (Vercel test) | [billing.md](../billing.md), [services/billing](../services/billing.md) |
| Card-deck lessons as a typed JSON contract rendered by the app | #13 description |
| Course content as code (`content/courses/*` → `supabase/seeds/*.sql`, published by Deploy) | #27 description, [Deploy](../deploy.md) |

## Template
```md
# ADR NNNN: <decision>
- Status: proposed | accepted (who, date) | superseded by NNNN
- Context: forces, constraints (free tier, one operator, portability…)

## Decision
## Alternatives considered (and why not)
## Consequences (+ / −, and when to revisit)
```
