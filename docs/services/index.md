# Service catalog

| Service | Path | Status | Port | Owns | DB role | Inbound | Outbound |
|---|---|---|---|---|---|---|---|
| web | `apps/web` | main | 3000 (public via Caddy) | nothing | user JWT (RLS) | browsers, Razorpay webhooks | Supabase, internal services |
| notifications | `services/notifications` | main | 8081 (internal) | `notify.*` | `notifications_service` | `POST /v1/send` (HMAC), outbox | Resend, WhatsApp (stub) |
| billing | `services/billing` | main | 8082 (internal) | `billing.*` | `billing_service` | signed BFF calls, webhook pass-through | Razorpay, `notify.outbox` |
| llm-hub | `services/llm-hub` | **PR #11** | internal | `llm_hub.*` | `llm_hub_service` | OpenAI-compatible API + `/v1/content/tasks` (virtual keys) | free-tier LLM providers, Ollama |
| shared | `packages/shared` | main | library | n/a | n/a | n/a | n/a |
| lms | `services/lms` | planned | | `lms.*` | `lms_service` | | |
| exams (AI grading worker) | `services/exams` | Phase 4 PR | 8084 (internal) | `exams.*` | `exams_service` (functions only) | `POST /v1/grading/run` (HMAC); rules are Postgres RPCs called by web | llm-hub, `notify.outbox` |
| certificates | `services/certificates` | Phase 5 PR | 8085 (internal) | nothing (rules + data in `achievements.*`, SQL RPCs) | none (stateless) | `POST /v1/pdf`, `/v1/credential`, `/v1/issuer` (HMAC) | none |
| referrals / payouts | none (SQL RPCs + web) | Phase 6 PR | n/a | `referrals.*` | none (definer RPCs; accrual trigger on `billing.orders`) | `/r/<code>`, `public.referral_*`, `public.staff_*` RPCs | `notify.outbox`; RazorpayX later |
| jobs worker | pg-boss on Postgres | proposed | | `pgboss.*` | | | |

Pages: [web](web.md) · [notifications](notifications.md) · [billing](billing.md) · [exams](exams.md) · [certificates](certificates.md) · [referrals & payouts](referrals.md) · [shared contracts](shared.md).
Pending services are documented in their PRs (`services/llm-hub/README.md` + ADR 0002 in #11); their pages move here
when they merge.

## Adding a service (checklist)
1. `services/<name>/` with `Dockerfile`, `.env.example`, `src/config.ts` (Zod-validated env), `/health` + `/ready`.
2. Migration: `create schema <name>`, NOLOGIN role `<name>_service`, grants on that schema only, RLS on every table.
3. Contracts in `packages/shared/src/<name>.ts` (Zod), HMAC via `@academy/shared/service-auth`.
4. Add to `docker-compose.yml` and `deploy/compose.yml` with `expose` only (no `ports`), on the `edge` network as
   `${APP_ENV}-<name>` if it needs a public hostname or a Kuma probe; CI image matrix. The Deploy workflow builds
   every `services/*/Dockerfile` (amd64 + arm64) automatically. Public route: add it to the site rendering in `_deploy.yml`.
5. Docs: a page here, a row in the table above, an ADR if it changes a decision, env/secrets in [deploy.md](../deploy.md).
