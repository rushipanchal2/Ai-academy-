# agents (`services/agents`)

The 24/7 worker that drafts academy content through the [LLM hub](llm-hub.md) and puts every draft in a human
review queue. **Rule: LLM advises, code decides.** The worker can only insert drafts; publishing happens inside
`review_decide()` (admin) or, for AI news only, `agents_auto_publish()` once the admin turns the news gate to `auto`.
Nothing is sent or posted outside the platform. Status: **PR pending** (stacked on llm-hub #11). Decision record:
[ADR 0003](../adr/0003-agents-worker.md).

## Pipelines (pg-boss cron, `Asia/Kolkata`)
| Queue | Default cron | LLM? | Does |
|---|---|---|---|
| `news-fetch` | `*/30 * * * *` | no | pulls `agent_sources` (RSS/Atom, HF daily papers), canonical URL + title-key dedupe, deterministic relevance score → `news_items` |
| `news-draft` | `10,40 * * * *` | yes | top items with score ≥ 0.6 → hub `short_card` → checks → `review_items` (auto-publish only if gate = auto) |
| `news-digest` | `30 7 * * *` | no | ≥ 3 shorts in 24 h → one newsletter draft per day (`digest:<date>`) |
| `content-factory` | `*/10 * * * *` | yes | admin-queued `content_plans` → hub `card_deck` / `quiz` → contract + critic checks → `review_items` |
| `ops` | `*/15 * * * *` | no | recover stranded work, prune logs (30/45 days), ntfy on hub outage / no free route / backlog ≥ 40 |

Queues use the `exclusive` policy (a slow run never overlaps the next tick), one retry, 7-day job retention.
Any replica may fire a tick; pg-boss guarantees one job per tick. Designed for one replica (stranded-item recovery at
startup assumes it).

## Quality gate on every draft
```mermaid
flowchart LR
  hub[hub content task<br/>Zod-validated, 2 repair turns] --> det[deterministic checks<br/>contract, word counts,<br/>numbers must appear in source]
  det --> critic[critic on tier-fast<br/>score 0-1 + issues]
  critic --> q[(review_items<br/>checks jsonb)]
  q -->|admin approve| pub[review_decide → agents_publish<br/>same transaction, audited]
  q -.->|news only, gate=auto,<br/>passed + score ≥ min| auto[agents_auto_publish]
```
`passed` = deterministic checks clean **and** the critic answered. The critic never blocks a draft from the queue;
it only blocks auto-publish (`news.auto_min_score`, default 0.8).

## Publish targets
| Kind | On approve |
|---|---|
| `short_card` | row in `ai_shorts` → `/news`, `/news/<slug>` (public, anon read) |
| `card_deck` | `lesson_content.cards` of the plan's target lesson (must be kind `cards`), else stays approved |
| `quiz` | appended to `quiz_questions` of the target lesson (must be kind `quiz`) |
| `newsletter`, `social_post`, `blog_post` | status `approved` only: a human sends/posts (no outbound connectors yet) |

## Budgets and quotas
- Daily caps in `agent_settings` (`news.daily_cap` 20, `content.daily_cap` 10), counted from `review_items` per IST day.
- Before an LLM run the worker asks the hub (`/internal/state`, needs `LLM_HUB_AGENT_SECRET`) whether `tier-content`
  has a usable route; if not the run is `skipped`, not failed. A retryable hub error (429/5xx/timeout) stops the batch
  and returns items to the queue.
- Hub virtual key: `keys create agents tier-content,tier-free,tier-fast --content` (budget 0 = free routes only).

## Data (migration `20261219000500_agents.sql`)
`agent_settings`, `agent_sources`, `agent_runs`, `news_items`, `content_plans`, `review_items`, `ai_shorts` in
`public` (admin-only RLS; `ai_shorts` public read). Worker role `agents_service`: insert/update drafts and logs, no
`update` on `review_items`, no write on `ai_shorts`/`lesson_content`. pg-boss tables live in schema `pgboss`
(created by the migration; the worker installs its tables with `createSchema: false`).

## Admin UI
`/admin/agents`: review queue with live previews (real card renderer), approve/reject with note, content plan form
(target lesson picker), gates and caps, sources on/off, last 25 runs. Public: `/news`.

## Config
`services/agents/.env.example`. Required: `DATABASE_URL` (member of `agents_service`), `LLM_HUB_URL`,
`LLM_HUB_API_KEY`. Optional: `LLM_HUB_AGENT_SECRET`, `NTFY_TOPIC_URL`, `SITE_URL`, `CRON_*`, `TZ_SCHEDULE`.
Run one pipeline by hand: `pnpm --filter @academy/agents run-once news-fetch`.
Deploy: [Oracle VM](../operations/agents-vm.md).
