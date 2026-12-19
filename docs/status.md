# Roadmap & status

_Last updated: 2026-12-19. Update this page in the PR that changes a phase, environment or open item._

## Phases
| Phase | Scope | State |
|---|---|---|
| 1 | Supabase Auth (email OTP, Google), RBAC, profiles (GSTIN/state), admin shell, audit log, notifications outbox | **Merged** (#1, #2) |
| 2 | LMS v1: catalog, paths, player, quizzes, progress; course builder, live sessions, assignments | **Merged** (#3) |
| 2.x | Free card-deck course "LLM Foundations for Builders" (`cards` lesson kind, content pipeline) | **PR #13 open** |
| 3 | Razorpay checkout, HMAC webhooks, coupons, 18% GST invoice PDFs (`services/billing`) | **PR #12 open** |
| Agent ops | LLM hub (free-tier multi-provider gateway + content tasks, `services/llm-hub`) | **PR #11 open**, stacked on #13 |
| 4 | Exam engine: timed MCQ, coding/AI assessments, auto-scoring | not started |
| 5 | Scoring dashboard, leaderboards, QR-verifiable certificates | not started |
| 6 | Referrals, commission ledger, withdrawals, payout approvals | not started |
| 7 | Hardening, SEO, rate limiting, production deploy, runbook | not started |

Each phase waits for Rishi's approval before the next starts.

## Merge-order hazard: duplicate migration version
PRs #11, #12 and #13 each add a migration with version **`20261219000100`**
(`llm_hub`, `phase3_billing`, `card_lessons`). `supabase db push` records one version per file, so whichever merges
second fails to deploy (or is silently skipped). Renumber on rebase, e.g. #13 → `…000100`, #12 → `…000200`,
#11 → `…000300` in merge order. CI now fails on duplicate versions (`gen-schema.mjs --check`).

## Environments
See [Environments](operations/environments.md). Test web: Vercel Hobby on Supabase `eavcyvnrwrgkcunjqaxx`.
Server deploys are built but off (`DEPLOY_SERVER` unset) until a server and domain exist. Production Supabase has
no migrations applied yet.

## Open items
- [ ] Supabase Auth dashboard per project: providers (Google needs a Google Cloud OAuth client), URL configuration,
      Magic Link + Confirm signup templates with the 6-digit code, custom SMTP before real users.
- [ ] `supabase/bootstrap_admin.sql` after first sign-in on each project.
- [ ] GHCR push `denied` for `ai-academy-web` / `ai-academy-notifications`: grant the repo Actions write access on each package.
- [ ] Follow-up migration: revoke `execute` on trigger functions from `authenticated` (advisor 0029); index `user_roles.granted_by`.
- [ ] Server + domain, then `DEPLOY_SERVER=true` per environment.
- [ ] Enable this docs site: Settings → Pages → Source "GitHub Actions", then repo variable `DOCS_PAGES=true`.
- [ ] Decide: close docs PRs #4 and #5 (superseded by this site; they still name the old test project `dcqwtk…`).

## Decision log
| Date | Decision |
|---|---|
| 2026-12-18 | Microservices monorepo over modular monolith ([ADR 0001](adr/0001-microservices.md)) |
| 2026-12-18 | Free tiers for dev/test; production on own servers; keep everything portable |
| 2026-12-18 | Free test web on Vercel Hobby until a server exists; no real payments there |
| 2026-12-19 | Test Supabase moved to `eavcyvnrwrgkcunjqaxx` (#10) |
| 2026-12-19 | Phase 3 (Razorpay) approved; LLM hub replaces the Bifrost plan (ADR 0002, PR #11) |
| 2026-12-19 | Docs as code: VitePress site from `docs/`, CI drift check |
