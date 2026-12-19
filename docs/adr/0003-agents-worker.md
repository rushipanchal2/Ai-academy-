# ADR 0003: Agents worker on pg-boss with a database-enforced review gate
- Status: accepted (Rishi asked for 24/7 content + marketing agents on free servers, 2026-12-19); PR pending
- Context: one operator, free tiers only, portable to own servers. Agents must run around the clock but must not
  publish wrong content or spend money. The design doc fixed "LLM advises, code decides" and gates G0-G4.

## Decision
- One Node worker (`services/agents`) with **pg-boss 12** on the existing Supabase Postgres for cron, retries and
  no-overlap (`exclusive` queues). Schema `pgboss` is created by our migration; the worker role cannot create schemas.
- Every LLM call goes through the **LLM hub** (content tasks + `tier-fast` critic); the worker holds a scoped virtual key.
- The **review gate lives in Postgres**: the worker role can insert `review_items` but not change their status or
  write any published table. Publishing is `agents_publish()` (SECURITY DEFINER), reachable only from
  `review_decide()` (admin, audited) or `agents_auto_publish()` (news only, gate = auto, checks passed, score ≥ min).

## Alternatives considered (and why not)
| Option | Why not |
|---|---|
| Trigger.dev / Inngest self-hosted | needs 2 extra VMs worth of RAM (Trigger.dev) or SSPL server (Inngest) |
| GitHub Actions cron | 5-min minimum and drift, public logs, ties prod jobs to CI minutes |
| `pg_cron` + edge functions | Supabase-specific (portability rule), no retries/backoff, logs in Postgres only |
| Gate enforced only in the worker | one bug or prompt injection away from publishing; the DB check survives both |
| n8n flows | another stateful service to run; code + tests are easier to review than flow JSON |

## Consequences
- \+ No new infrastructure; runs on the Oracle free VM or anywhere Docker runs. Jobs survive restarts.
- \+ An injected feed item can at most produce a draft; it cannot publish or reach users.
- − pg-boss polls Postgres (5 queues × 15 s); fine on the free tier, revisit if connections get tight.
- − Single-replica assumption for stranded-work recovery; add a lease column before running two workers.
