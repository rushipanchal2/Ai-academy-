# AI Academy engineering docs

Developer and architect documentation for the AI Academy platform: an India-first learning platform (LMS, exams,
certificates, Razorpay billing with GST, referrals) run end to end by agents, with one human operator.

These pages are the source of truth for **how the system is built and operated**. They live next to the code, are
reviewed in the same PRs, and CI fails a PR that changes architecture-relevant code without touching them
(see [Keeping docs current](contributing/docs.md)). Rendered as a site with VitePress; every page also reads fine on GitHub.

## Read in this order
| If you want to… | Read |
|---|---|
| Understand the system in 10 minutes | [System overview](architecture/overview.md) → [Key flows](architecture/flows.md) |
| Change the database | [Data model & RLS](architecture/data-model.md), [schema reference (generated)](reference/schema.md) |
| Add or change a route, action or service | [Security model](architecture/security.md), [Service catalog](services/index.md) |
| Run it on your machine | [Local development](operations/local-dev.md) |
| Ship or roll back | [Environments](operations/environments.md), [Deploy pipeline](deploy.md), [Runbook](operations/runbook.md) |
| Know why something is the way it is | [Decisions (ADRs)](adr/index.md) |
| Know what is built, pending or next | [Roadmap & status](status.md) |

## Architecture in one paragraph
A pnpm + Turborepo monorepo of small deployables: `apps/web` (Next.js 16 UI + backend-for-frontend) is the only
public entry point; back-end services (`notifications`, `billing`, `exams`, `certificates`, `referrals` logic in SQL, `llm-hub`,
`agents`) are private Hono/Node containers. All of them share one Supabase Postgres but each owns its own schema and connects as its own NOLOGIN role.
Users reach data through PostgREST under Row Level Security; services talk to each other through a transactional
outbox (async, default) or HMAC-signed internal HTTP (sync). Everything is built for free tiers now and
portable to self-hosted servers later (Docker images, Next `standalone`, self-hostable Supabase, no Vercel-only features).

## Conventions in these docs
- **Terse and decision-focused.** State the trade-off, link the code. No tutorials for things the vendor docs cover.
- **Pending work is labelled.** Anything that exists only in an open PR says so, with the PR number.
- **Diagrams are Mermaid** in fenced blocks, so they diff in review and render both on GitHub and on the site.
- **Generated pages are never hand-edited** (`reference/schema.md`).
