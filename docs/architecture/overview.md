# System overview

## Context
Who and what talks to the platform.

```mermaid
flowchart LR
  learner([Learner / student]):::person
  staff([Instructor / admin]):::person
  rishi([Operator: Rishi]):::person
  subgraph academy[AI Academy platform]
    web[web: Next.js UI + BFF]
    svc[private services]
  end
  supa[(Supabase: Postgres, Auth, PostgREST)]
  rzp[Razorpay]
  resend[Resend email]
  wa[WhatsApp Business API]
  llm[LLM providers: free tiers + self-hosted SLMs]
  gh[GitHub: CI/CD, ntfy alerts]

  learner -->|HTTPS| web
  staff -->|HTTPS| web
  rishi -->|reviews, approves prod deploys| gh
  web <-->|JWT, RLS| supa
  svc <-->|service roles| supa
  web -->|Checkout.js| rzp
  rzp -->|webhooks, HMAC| web
  svc --> resend
  svc -.stub.-> wa
  svc --> llm
  gh -->|migrations, images, SSH deploy| academy
  classDef person fill:#eef,stroke:#88a
```

## Containers
What runs, where it stores state, how it talks. Dashed = in an open PR, not on `main` yet.

```mermaid
flowchart TB
  browser[Browser]
  subgraph edge[Public edge, one per host]
    caddy[edge Caddy: TLS, reverse proxy<br/>infra/host]
  end
  subgraph app[Private Docker network]
    web["web (apps/web)<br/>Next.js 16 App Router<br/>UI + BFF, :3000"]
    notif["notifications (services/notifications)<br/>Hono API + outbox worker, :8081"]
    billing["billing (services/billing)<br/>Hono, Razorpay, GST invoices, :8082"]
    exams["exams (services/exams)<br/>LLM grading worker, :8084"]
    certs["certificates (services/certificates)<br/>PDF + Open Badges signer, :8085, no DB"]
    hub["llm-hub (services/llm-hub)<br/>LLM gateway + content tasks"]
    agents["agents (services/agents)<br/>pg-boss cron: content, AI news<br/>drafts → review queue"]
  end
  subgraph supabase[Supabase project per environment]
    auth[Auth: email OTP, Google]
    rest[PostgREST]
    pg[("Postgres<br/>public · notify · billing · exams · achievements · referrals · llm_hub")]
  end

  browser --> caddy --> web
  caddy -.->|HUB_DOMAIN, bearer| hub
  browser -->|session cookie, JWT| auth
  web -->|user JWT, RLS| rest --> pg
  web -->|HMAC-signed HTTP| notif
  web -.->|HMAC-signed HTTP| billing
  notif -->|notifications_service role| pg
  billing -.->|billing_service role| pg
  web -.->|HMAC nudge after submit| exams
  web -.->|HMAC: snapshot in, PDF / VC-JWT out| certs
  exams -.->|exams_service: claim/record functions| pg
  exams -.->|tier-smart / tier-code| hub
  hub -.->|llm_hub_service role| pg
  agents -.->|virtual key| hub
  agents -.->|agents_service role: insert drafts| pg
  agents -.-> feeds[RSS, arXiv, HF papers]
  notif --> resend[Resend]
  billing -.-> rzp[Razorpay API]
  hub -.-> providers[Groq, Gemini, OpenRouter, NVIDIA, DashScope, Ollama…]
  classDef pending stroke-dasharray: 5 5
```

| Container | Tech | Exposure | State |
|---|---|---|---|
| `web` | Next.js 16 (App Router, Cache Components, `output: standalone`), Tailwind v4, shadcn/ui | public via edge Caddy | none of its own; reads/writes as the user through RLS |
| `notifications` | Node 22, Hono, `pg` | internal only | `notify.outbox` |
| `billing` | Hono, Razorpay, react-pdf | internal only (runs with profile `web`); also embeddable in-process for the Vercel test | `billing.*` |
| `exams` | Hono worker, `pg` | internal only (profile `web`); embeddable in web for the Vercel test | `exams.*` (rules are SQL RPCs) |
| `certificates` | Hono, react-pdf, `node:crypto` RS256 | internal only (profile `web`); embeddable in web | none (certificate rows are `achievements.*`, owned by SQL RPCs) |
| `llm-hub` | Hono, OpenAI-compatible passthrough + Anthropic adapter | internal; optionally public at `HUB_DOMAIN` (bearer keys) so Vercel web can call it | `llm_hub.*` |
| host stack (`infra/host`) | Caddy, Uptime Kuma, Beszel, Ollama | Caddy public; monitoring UIs behind auth; Ollama internal | Docker volumes on the host |
| `agents` | Node 22, pg-boss 12, fast-xml-parser | no inbound (health on :8083) | `agent_*`, `news_items`, `content_plans`, `review_items`, `ai_shorts`, `pgboss.*` |
| Supabase | managed (free tier) now; self-hostable later | public API (anon/publishable key, RLS) | everything |

Details per service: [Service catalog](../services/index.md).

## Deployment topology
```mermaid
flowchart LR
  dev[feature branch] -->|PR, ci-ok| main
  main -->|Deploy workflow| ghcr[(GHCR images, tagged by SHA)]
  main -->|supabase db push over session pooler| test_db[(Supabase test)]
  ghcr -->|SSH + compose up| test_srv[test server]
  test_srv -->|ntfy: approve?| approval{{production env approval}}
  approval --> prod_db[(Supabase prod)]
  approval --> prod_srv[production server]
  main -.->|Vercel Git integration, web only| vercel[Vercel Hobby test]
```
- **Today:** test web runs on Vercel Hobby (`billing` embedded in-process) against Supabase test. Services, Ollama and
  monitoring go on an Oracle Always Free Arm VM built by `infra/` ([Servers](../operations/servers.md), ADR 0004);
  server steps stay gated by `DEPLOY_SERVER=true` until that VM exists.
- **Production target:** Rishi's own servers (MilesWeb Node hosting / VPS), same bootstrap and pipeline. Vercel Hobby forbids commercial use, so no real payments are taken there. See [Environments](../operations/environments.md).

## Principles and the trade-offs behind them
| Principle | Why | Cost we accept |
|---|---|---|
| Microservices in a monorepo ([ADR 0001](../adr/0001-microservices.md)) | Independent deploys and failure isolation for async work; schemas are ready seams for separate DBs | More moving parts for one operator; mitigated by one repo, one CI, shared contracts |
| One Postgres, schema-per-service, role-per-service | Free tier has one DB; grants give logical isolation now | Shared failure domain and connection limit |
| Postgres is the security boundary (RLS everywhere) | The publishable key is in every browser; app bugs must not leak data | Policies and `SECURITY DEFINER` RPCs need tests (`supabase/tests`) |
| Outbox over a message broker | Exactly-once *effect* with one transaction, no extra infra | Polling latency (~2 s), single-DB coupling |
| "LLM advises, code decides" | Access, pass/fail, certificates and money must be deterministic and auditable | LLM output always goes through validators and human gates |
| Portable by default | Production moves to own servers | No Vercel-only features (edge config, KV, cron); Docker for everything |
| Free tiers first | Pre-revenue | Rate limits, paused projects after 7 idle days, 100 emails/day |
