# agents (`services/agents`)

The 24/7 worker that drafts academy content through the [LLM hub](llm-hub.md) and puts every draft in a human
review queue. **Rule: LLM advises, code decides.** The worker can only insert drafts; publishing happens inside
`review_decide()` (admin) or, for AI news only, `agents_auto_publish()` once the admin turns the news gate to `auto`.
Nothing is sent or posted outside the platform. Status: **PR #17** (stacked on llm-hub #11). Decision record:
[ADR 0003](../adr/0003-agents-worker.md).

## Pipelines (pg-boss cron, `Asia/Kolkata`)
| Queue | Default cron | LLM? | Does |
|---|---|---|---|
| `news-fetch` | `*/30 * * * *` | no | pulls `agent_sources` (RSS/Atom, HF daily papers), canonical URL + title-key dedupe, deterministic relevance score → `news_items` |
| `news-draft` | `10,40 * * * *` | yes | top items with score ≥ 0.6 → hub `short_card` → checks → `review_items` (auto-publish only if gate = auto) |
| `news-digest` | `30 7 * * *` | no | ≥ 3 shorts in 24 h → one newsletter draft per day (`digest:<date>`) |
| `content-factory` | `*/10 * * * *` | yes | admin-queued `content_plans` → hub `card_deck` / `quiz` → contract + critic checks → `review_items` |
| `marketing-plan` | `0 8 * * *` | no | briefs from new AI shorts (top 2/day), a Monday blog brief from the week's shorts, and active campaigns (posts spread over the week, rotating angles) |
| `marketing-draft` | `20 * * * *` | yes | briefs → `tier-content` (own Zod contract, 1 repair turn) → brand checks + critic → one review item per channel with a calendar slot |
| `ops` | `*/15 * * * *` | no | recover stranded work, prune logs (30/45 days), ntfy on hub outage / no free route / backlog ≥ 40 |

Feed text is untrusted: `stripHtml` drops script/style blocks (tolerant end tags) and tags, and decodes entities in one
pass (no double unescaping). Output is plain text for prompts and storage, never rendered as HTML.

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

## Marketing (brand voice → briefs → drafts → calendar)
- **Brand profile** (`agent_settings` key `brand.profile`, edited in `/admin/marketing`): name, tagline, audience,
  voice traits, "never say" list, hashtags, CTA URL, emoji policy. Injected into every marketing prompt.
- **Briefs** (`marketing_briefs`): `social_pack` (LinkedIn post, X thread, Instagram carousel slides + caption),
  `blog_post` (title/slug/meta/keywords/markdown, SEO structure checks), `newsletter`. Sources: admin form, fresh
  AI shorts, weekly blog, campaigns. `source_ref` makes auto-briefs idempotent.
- **Brand checks** (deterministic, decide `passed`): banned phrases, emoji, links not in the brief, numbers not in
  the brief, channel length limits, blog word count / H2 structure / keyword in title. Failing drafts get one repair
  turn with the exact issues, then go to review flagged rather than dropped.
- **Calendar**: each draft gets the next free IST slot for its channel (LinkedIn Tue to Thu 09:30, X weekdays 18:30 + Sat
  11:00, Instagram Wed/Sat 19:00, blog Mon 10:00, email Fri 08:00).
- **Posting is manual**: approve in the review queue → `/admin/marketing` "Ready to post" → copy, post, then
  `marketing_mark_posted(id, url)` (admin, audited). A social/email connector can replace that step later behind
  the same approval.

## Budgets and quotas
- Daily caps in `agent_settings` (`news.daily_cap` 20, `content.daily_cap` 10, `marketing.daily_cap` 12), counted from `review_items` per IST day.
- Before an LLM run the worker asks the hub (`/internal/state`, needs `LLM_HUB_AGENT_SECRET`) whether `tier-content`
  has a usable route; if not the run is `skipped`, not failed. A retryable hub error (429/5xx/timeout) stops the batch
  and returns items to the queue.
- Hub virtual key: `keys create agents tier-content,tier-free,tier-fast --content` (budget 0 = free routes only).

## Data (migrations `20261219000500_agents.sql`, `20261219000600_marketing.sql`)
`agent_settings`, `agent_sources`, `agent_runs`, `news_items`, `content_plans`, `review_items` (+ `channel`,
`scheduled_for`), `ai_shorts`, `marketing_campaigns`, `marketing_briefs` in `public` (admin-only RLS; `ai_shorts` public read). Worker role `agents_service`: insert/update drafts and logs, no
`update` on `review_items`, no write on `ai_shorts`/`lesson_content`. pg-boss tables live in schema `pgboss`
(created by the migration; the worker installs its tables with `createSchema: false`).

## Admin UI
`/admin/agents`: review queue with live previews (real card renderer), approve/reject with note, content plan form
(target lesson picker), gates and caps, sources on/off, last 25 runs. `/admin/marketing`: 14-day calendar, ready-to-post
(copy + mark posted), briefs, campaigns, brand voice. Public: `/news`.

## Config
`services/agents/.env.example`. Required: `DATABASE_URL` (member of `agents_service`), `LLM_HUB_URL`,
`LLM_HUB_API_KEY`. Optional: `LLM_HUB_AGENT_SECRET`, `NTFY_TOPIC_URL`, `SITE_URL`, `CRON_*`, `TZ_SCHEDULE`.
Run one pipeline by hand: `pnpm --filter @academy/agents run-once news-fetch` (in the image: `node dist/cli.js <queue>`).
Deploy: compose profile `agents` on the free server ([setup](../operations/agents-vm.md)).
