# LLM hub (`services/llm-hub`)

An OpenAI-compatible gateway that spreads AI Academy's LLM traffic across every free-tier provider. Its first job is content creation: card decks, quizzes and AI Shorts for the courses. Apps ask for an **alias** such as `tier-content` and never name a vendor model. The hub picks the provider, fails over on 429 or 5xx errors, stays under each free quota and logs token usage. It never stores prompt text.

Design and trade-offs: [ADR 0002](../../docs/adr/0002-llm-hub.md).

## Providers and keys

Put each key in `services/llm-hub/.env`, which git ignores. Never commit a key. A provider with no key is skipped, so you can enable providers one at a time. Run `pnpm --filter @academy/llm-hub providers` to see which ones are configured.

| Provider | Env vars | Tier | Trains on prompts | Free allowance (checked 2026-12-19) | Sign up |
|---|---|---|---|---|---|
| Groq | `GROQ_API_KEY` | free | treated as yes | ~30 RPM, 1,000 RPD, 6-12k TPM per model | console.groq.com/keys |
| Google AI Studio (Gemini) | `GEMINI_API_KEY` | free | **yes** | per project, see aistudio.google.com/rate-limit (resets at midnight Pacific) | aistudio.google.com/apikey |
| OpenRouter `:free` | `OPENROUTER_API_KEY` | free | varies | 20 RPM and 50 RPD across all free models (1,000 RPD after a one-time $10 top-up: raise `limits.rpd`) | openrouter.ai/settings/keys |
| Cloudflare Workers AI | `CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID` | free | no | 10,000 neurons/day | dash.cloudflare.com |
| Alibaba Model Studio (Qwen) | `DASHSCOPE_API_KEY` | trial | treated as yes | ~1M tokens per model for 90 days (Singapore region). **Turn on "Free Quota Only"** or calls are billed once the grant runs out | modelstudio.console.alibabacloud.com |
| NVIDIA NIM (build.nvidia.com) | `NVIDIA_API_KEY` | trial, *evaluation terms* | treated as yes | 1,000 credits (up to 5,000 on request), 40 RPM | build.nvidia.com |
| Cerebras | `CEREBRAS_API_KEY` | trial | treated as yes | trial credits | cloud.cerebras.ai |
| Hugging Face Inference Providers | `HF_TOKEN` | trial | treated as yes | small monthly credit | huggingface.co/settings/tokens |
| Cohere | `COHERE_API_KEY` | trial, *evaluation terms* | yes | 1,000 calls/month | dashboard.cohere.com |
| Ollama / llama.cpp (self-hosted) | `OLLAMA_BASE_URL` | local | no | unlimited | ollama.com |
| Anthropic (optional, paid) | `ANTHROPIC_API_KEY` | paid | no | none. Set a hard cap in the console | console.anthropic.com |
| Gemini paid (optional) | `GEMINI_PAID_API_KEY` | paid | no | none. Set a budget cap | aistudio.google.com |

The hub only uses NVIDIA and Cohere for keys created with `--eval-terms`, because their free terms cover prototyping. Paid providers are used only by keys with `--budget` above 0, and only until that month's budget is spent.

Model IDs, limits and chains live in [`config/routes.json`](config/routes.json), and changes to it go through a PR. CI rejects any change that would let `tier-private` or `tier-local` reach a provider that trains on prompts. Each Monday the `LLM hub model sync` workflow opens an issue if a configured free model has disappeared.

### Accounts from the admin page (key store)
Instead of (or as well as) env vars, add keys in **/admin/llm-hub → Accounts and keys**. Set `KEY_STORE_KEY` on the hub
first. Each account is verified with a 1-token call, encrypted (AES-256-GCM, AAD = row id + provider) and stored in
`llm_hub.provider_credentials`; it is never returned, only replaced. Every account routes as its own target
(`model@label`) with its own quota counters and breaker.

**One primary per provider; extra accounts are standby.** A standby account (e.g. a second Gmail for Gemini) serves
only when the primary's routes are failing for non-quota reasons (revoked key, outage). It never takes over when the
primary is rate limited or out of daily quota: stacking free tiers across accounts breaks OpenRouter's terms (one
account per user) and Google's/Groq's rules on getting around limits, and a ban would take the primary key with it.
The env key, when set, is the primary. Remove = disable first, then remove.

## Aliases

| Alias | Use | Policy |
|---|---|---|
| `tier-content` | course card decks, quizzes, shorts | strong free models, spread by remaining quota, 90 s timeout |
| `tier-free` | bulk public work | every free quota, spread by remaining quota |
| `tier-fast` | short interactive turns | lowest latency first |
| `tier-smart` / `tier-code` | reasoning / code | paid zero-training first if budgeted, then free |
| `tier-private` | learner PII, confidential | local or paid zero-training only. Returns **503 and never falls back to a free tier** |
| `tier-local` | zero egress | Ollama only |
| `embed-free` / `embed-local` | embeddings | one model per alias (vectors from different models can't be compared) |

## Run

```bash
cp services/llm-hub/.env.example services/llm-hub/.env      # add the keys you have
# DB: apply supabase/migrations (Deploy workflow does this), then once, as admin:
#   create user llm_hub_app login password '...'; grant llm_hub_service to llm_hub_app;
pnpm --filter @academy/llm-hub dev                           # or: docker compose up llm-hub
ADMIN_DATABASE_URL=postgres://... pnpm --filter @academy/llm-hub keys create course-builder tier-content,tier-free --content
```

Any OpenAI SDK works:

```python
client = OpenAI(base_url="http://127.0.0.1:4000/v1", api_key=os.environ["OMNILLM_API_KEY"])
client.chat.completions.create(model="tier-free", messages=[...])
```

Each response carries the headers `x-omnillm-provider`, `x-omnillm-model`, `x-omnillm-fallback` and `x-omnillm-cache`. To force tier-private semantics on any alias, send `x-omnillm-data-class: sensitive`, which removes every provider that trains on prompts. A request with `temperature: 0`, or one that sends `x-omnillm-cache: force`, is served from the exact-match cache for 7 days. Sensitive requests are never cached.

## Content creation

`POST /v1/content/tasks` takes a key created with `--content`.

```json
{ "kind": "card_deck", "input": { "course": "LLM Foundations", "lesson": "Tokens & context windows",
  "objectives": ["Explain tokens", "Budget a context window"], "cardCount": 8, "sourceNotes": "..." } }
```

- `card_deck` output must pass `CardDeck` from `@academy/shared/cards`, the same contract the web renderer uses. The hub also checks that at least 60% of cards carry a visual, with at least 4 different visual types. If a reply fails, the model gets up to two repair turns that quote the exact errors.
- `quiz` output matches `public.quiz_questions`.
- `short_card` produces the AI Shorts payload from the handbook.

Jobs are idempotent: the key is your `idempotencyKey`, or a hash of the input and prompt version. Repeating a request returns the stored draft for free. Output is a draft. Publishing it to a lesson stays a separate decision.

Batch generation runs in the agents worker (`content-factory`: queue plans in `/admin/agents`, drafts land in the review queue). One-off drafts: the content runner on `/admin/llm-hub`. The old file-writing batch CLI was removed (superseded, and it wrote network output straight to disk).

## Operations

- Built-in timers: **heal** every 5 min moves expired circuit breakers to half-open, prunes telemetry older than 14 days and sends an ntfy alert when an alias loses every route. **Probe** every 30 min sends a 4-token check, but only to models that served no real traffic in that window.
- `GET /internal/state` shows breakers, quota counters and configured providers. `GET /internal/usage?days=7` shows tokens, fallback %, cache %, p50/p95 latency and cost per alias and provider. Both need `Authorization: Bearer $AGENT_SECRET`.
- Revoke a key with `keys revoke <prefix>`. Revocation takes effect within 30 s.
- Rotate provider keys every 90 days: edit `.env` and restart. Keys live only in env and never in the database.
- On a box you control, bind the hub to 127.0.0.1 or a private interface (Tailscale, Docker network) behind the edge proxy. On a PaaS (TEST runs on Render free, see `render.yaml` and docs/services/llm-hub.md) it is public HTTPS: `/v1/*` needs a virtual key and `/internal/*` the `AGENT_SECRET`; only `/health` is open.
