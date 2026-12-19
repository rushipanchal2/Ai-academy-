# llm-hub (`services/llm-hub`)

The internal gateway for every LLM call in the academy. It speaks the OpenAI API, routes each call across free-tier
providers with failover, and keeps each provider under its free quota. It also runs content tasks (card decks,
quizzes, AI Shorts) that must pass our shared contracts. Decision record: [ADR 0002](../adr/0002-llm-hub.md).
Provider sign-up links and allowances: `services/llm-hub/README.md`.

## API
| Route | Auth | Behaviour |
|---|---|---|
| `GET /health`, `GET /ready` | none | liveness, DB check |
| `POST /v1/chat/completions` | virtual key (`sk-omni-…`) | OpenAI shape, SSE supported; `model` = alias (`tier-free`, `tier-content`, …). Response headers `x-omnillm-provider/model/fallback/cache` |
| `POST /v1/embeddings`, `GET /v1/models` | virtual key | embeddings via `embed-*` aliases; models = aliases the key may use |
| `POST /v1/content/tasks` | virtual key with `allow_content` | `card_deck` / `quiz` / `short_card`; Zod-validated, up to 2 repair turns, idempotent (201 new, 200 replay) |
| `/internal/state`, `/internal/usage`, `/internal/probe`, `/internal/heal` | `AGENT_SECRET` bearer | breaker + quota state, 7-day usage, on-demand probe/heal (used by `/admin/llm-hub`) |
| `GET/POST /internal/accounts`, `PATCH/DELETE /internal/accounts/:id`, `POST …/:id/verify` | `AGENT_SECRET` bearer (+ `x-actor-id`) | provider accounts in the key store (pending PR). Create verifies with a 1-token call; keys are write-only (responses carry a 4-char hint); delete needs `disabled` first; audited to `agent_actions` |

## Routing
`config/routes.json`: providers → models → aliases. A 429 fails over at once and opens the breaker for `Retry-After`;
three 5xx open it for 120 s, then half-open. The `headroom` strategy sends traffic to the model with the most free
quota left (RPM/TPM/RPD/TPD, provider pools, lifetime grants; per-provider reset timezone). `tier-private`,
`tier-local` and the `x-omnillm-data-class: sensitive` header never reach providers that train on prompts.
Evaluation-terms providers (NVIDIA, Cohere) need a key created with `--eval-terms`. Key budget gates paid routes only.

## Accounts and key store (pending PR)
Several accounts per provider (env key + any added from `/admin/llm-hub`). Each account is its own target
`model@label` with separate quota counters and breaker. **One primary per provider, the rest standby** (Rishi,
2026-12-20): standby serves only when every primary route of that model fails for non-quota reasons, never on 429 or
spent quota, because stacking free tiers across accounts breaks provider terms. Extra primaries are demoted in code.
Keys are AES-256-GCM sealed by the hub under `KEY_STORE_KEY` (AAD = row id + provider), so the DB and the web app
only ever see ciphertext / a hint. Rotation: set the new key, move the old one to `KEY_STORE_PREVIOUS_KEYS`, restart;
rows are re-sealed on load.

## Data
Schema `llm_hub` (role `llm_hub_service`): `virtual_keys` (sha256 only; the service cannot insert, keys are minted by
the CLI), `route_state`, `quota_usage`, `request_logs` (metadata only, never prompt text; pruned after 14 days),
`response_cache` (temperature 0, public only), `health_probes`, `agent_actions`, `content_jobs`,
`provider_credentials` (ciphertext only; pending PR).

## Config
`PORT` (4000), `DATABASE_URL` (LOGIN user granted `llm_hub_service`), `AGENT_SECRET` (≥ 32 chars), `KEY_STORE_KEY` +
`KEY_STORE_PREVIOUS_KEYS` (optional, key store), `NTFY_TOPIC_URL`
(optional) and provider keys: `GROQ_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY`, `CLOUDFLARE_API_TOKEN` +
`CLOUDFLARE_ACCOUNT_ID`, `DASHSCOPE_API_KEY`, `NVIDIA_API_KEY`, `CEREBRAS_API_KEY`, `HF_TOKEN`, `COHERE_API_KEY`,
`OLLAMA_BASE_URL`, optional paid `ANTHROPIC_API_KEY`, `GEMINI_PAID_API_KEY`. A provider without a key is skipped.

## Running it
Not on Vercel (long-running timers). Run `docker compose up llm-hub` or `pnpm --filter @academy/llm-hub dev` on a
VM or laptop, mint a key with `pnpm --filter @academy/llm-hub keys create admin-console <aliases> --content`, and set
`LLM_HUB_URL`, `LLM_HUB_API_KEY`, `LLM_HUB_AGENT_SECRET` (server-only) on the web app. For the Vercel test site,
expose the hub with `cloudflared tunnel --url http://localhost:4000`. Not yet in the Deploy workflow.

## Tests
Unit tests (`pnpm --filter @academy/llm-hub test`) and `supabase/tests/40_llm_hub_test.sql` + `41_llm_hub_credentials_test.sql`
in `pnpm test:db`.
