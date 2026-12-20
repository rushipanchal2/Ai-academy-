# ADR 0002: In-house LLM hub (`services/llm-hub`) instead of LiteLLM or Bifrost

- Status: proposed (2026-12-19), PR "LLM hub for content creation"
- Inputs: Rishi's PRD "Personal Centralized LLM Hub & Secure API Gateway" (v1.0 LiteLLM plan, plus v2.0 serverless revision) and the AI Academy Developer Handbook. Rishi said the documents are guidance, not a spec.

## Decision

A small TypeScript service in the monorepo (Hono, about 1,500 lines) implements the PRD's v2.0 routing design (section 13.4). It runs as a long-lived container, and its state lives in the `llm_hub` schema of our existing Postgres.

| PRD said | We did | Why |
|---|---|---|
| LiteLLM proxy (v1) | No LiteLLM | Releases were compromised in March and October 2026. The gateway holds every provider key, which makes it the worst place for supply-chain risk. |
| Bifrost (earlier agent-ops design) | Dropped for now | The routing rules (privacy classes, eval-terms gating, free-quota spreading, budget = paid-only switch) are ours anyway. A third-party gateway would add a container and a second config language without removing that code. Most providers speak the OpenAI format, so the adapter is a passthrough plus one Anthropic translator. |
| Vercel Hobby data plane plus GitHub Actions SRE cron (v2) | Long-running Node container, with heal and probe on internal timers | We deploy to our own servers (portability rule). Vercel Hobby is non-commercial, and a serverless gateway needs public exposure for GitHub cron to reach it. Internal timers keep the hub private (NFR-01). |
| Redis for rate-limit state | In-process counters, persisted to Postgres (`quota_usage`, `route_state`) and re-read every 15 s | One container fewer on a free VM. This assumes a single replica. A second replica would only make counting less precise, never leak data. |
| SOPS + age encrypted `.env` in git | Keys only in host `.env` or GitHub environment secrets | The repo is public, so encrypted blobs in it buy little. We already use per-environment secrets. SOPS can be added later without code changes. |
| Six tier aliases | Six tiers + `tier-content` + embed aliases | Content generation needs strong JSON output from free models only. Embedding aliases have one model each because vectors from different models can't be compared. |
| 2 retries with 1 s/2 s backoff, then failover | 429: fail over at once. 5xx/timeout: one retry after 500 ms, then fail over. 400/404/413/422: next provider with no breaker penalty. | Meets the sub-2 s failover target (NFR-02). A 413 (context too long) on Groq should go to Gemini, not count as an outage. |
| Budget exceeded → 402 | Budget gates **paid** routes only. Free and local keep working. `budget = 0` means free only. | Free routes cost nothing. Blocking them helps nobody. |

## Routing algorithm
1. Authenticate the virtual key (sha256 lookup, cached 30 s). Check the alias allowlist, sensitive-data permission and per-key RPM.
2. Build candidates from the alias chain. Drop any provider without a configured key. Drop providers that train on prompts when the request is sensitive or the alias is private. Drop evaluation-terms providers unless the key allows them, and paid providers unless budget remains.
3. Drop candidates with an open circuit or exhausted quota. Quota covers model RPM/TPM/RPD/TPD, provider-wide pools (OpenRouter 50 RPD) and lifetime grants (DashScope 1M tokens, NVIDIA credits), counted per provider reset timezone.
4. Order the rest: closed before half-open. Then the `headroom` strategy sorts by remaining-quota quartile (spreading load over all free quotas), with chain priority as tiebreak; the `priority` strategy uses chain order.
5. Try each in turn. A 429 opens the circuit for Retry-After seconds, and a long one marks the day exhausted. Three consecutive 5xx/timeouts open the circuit for 120 s. Each outcome goes to `record_route_outcome`.

## Addendum 2026-12-20: provider accounts
Keys can also live in an encrypted key store (`llm_hub.provider_credentials`, AES-256-GCM under `KEY_STORE_KEY`)
managed from `/admin/llm-hub`, so adding a provider account no longer needs a redeploy. Alternatives rejected:
Supabase Vault (ties the hub to Supabase, and the service role could read plaintext through it), a separate secrets
manager (another service on a free VM). Multi-account policy: one primary per provider, extras standby for failover
only, never quota pooling, because OpenRouter's terms forbid multiple accounts to bypass limits and Google/Groq forbid
getting around limits.

## Consequences
- We own about 1,500 lines of gateway code, with 41 unit tests and 17 SQL assertions. New OpenAI-compatible providers are config-only.
- Not built yet: admin UI (`/internal/usage` and `/internal/state` serve JSON for now), semantic cache, an async queue for content jobs (synchronous now; pg-boss later), and Ollama on the Oracle VM.
