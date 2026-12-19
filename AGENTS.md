# Agent and contributor rules

Applies to humans and coding agents (Claude Code reads this through `CLAUDE.md`). Engineering docs live in `docs/`
(start at `docs/index.md`); read the relevant page before changing an area.

## Docs are part of the change
- Any PR that changes `services/`, `supabase/migrations/`, `packages/shared/src/`, `apps/web/src/proxy.ts`,
  `apps/web/src/lib/auth/`, `apps/web/src/lib/action.ts`, `apps/web/src/app/api/`, deploy config, workflows that
  deploy, or any `.env.example` **must update the matching page in `docs/` in the same PR**.
  The map of change → page is in `docs/contributing/docs.md`. CI (`Docs / drift`) enforces it; the label
  `docs-not-needed` is only for changes with no architectural effect, with the reason in the PR body.
- After any migration change run `pnpm --filter @academy/docs schema` and commit `docs/reference/schema.md`
  (CI fails if it is stale, if a table has RLS off, or if two migrations share a version prefix).
- Mark work that exists only in an open PR as pending with its PR number; update `docs/status.md` when a PR merges
  or a phase changes state.
- New expensive-to-reverse decision → new ADR in `docs/adr/` + row in `docs/adr/index.md`.
- Keep pages terse and trade-off focused; the audience is senior engineers. Mermaid for diagrams.

## Non-negotiables (details in docs/architecture/security.md)
- Every route, action and RPC checks auth + role and Zod-parses input; Postgres RLS on every table.
- Payment, certificate, exam and payout paths are idempotent and transactional.
- Migrations are forward-only, idempotent, uniquely versioned. Never edit an applied migration.
- No secrets, service-role keys or real user data in the repo (it is public).
- Keep everything portable: no Vercel-only features; every service ships as a Docker image.
