# Roadmap & status

_Last updated: 2026-12-21. Update this page in the PR that changes a phase, environment or open item._

## Phases
| Phase | Scope | State |
|---|---|---|
| 1 | Supabase Auth (email OTP, Google), RBAC, profiles (GSTIN/state), admin shell, audit log, notifications outbox | **Merged** (#1, #2) |
| 2 | LMS v1: catalog, paths, player, quizzes, progress; course builder, live sessions, assignments | **Merged** (#3) |
| 2.x | Free card-deck course "LLM Foundations for Builders" (`cards` lesson kind, content pipeline) | **Merged** (#13) |
| Content | Flagship paid course "Applied LLM Engineering" (10 modules, 20 decks, 9 checkpoints, 4 rubric-graded projects, capstone, 90-min final; ₹39,999 list + `FOUNDING10K` ₹10,000 launch coupon), free course module 5 + final check, exams/coupons in the content pipeline, Deploy publishes `supabase/seeds/*.sql` to the deploy environment | **Merged** (#27, #28) |
| 3 | Razorpay checkout, HMAC webhooks, coupons, 18% GST invoice PDFs (`services/billing`) | **Merged** (#12); Razorpay test keys pending (Rishi) |
| Agent ops | LLM hub (free-tier multi-provider gateway + content tasks, `services/llm-hub`); provider accounts + encrypted key store | **Merged** (#11, #23); TEST host = Render free via `render.yaml` (**Merged** #30, not yet deployed) |
| Agent ops | 24/7 agents worker: course content factory, AI news + digest, marketing (brand voice, social/blog/newsletter drafts, campaign calendar), review queue, `/news` (`services/agents`) | **Merged** (#17, landed with #11) |
| 4 | Exam engine: timed exams (single/multi/short/descriptive/code), server deadlines, anti-cheat signals, SQL auto-scoring, LLM grading via the hub with staff review (`services/exams`, [ADR 0005](adr/0005-exam-engine.md)) | **Merged** (#20); needs `exams_app` role + hub key per env |
| 5 | Scoring dashboard (XP, rank, streak, heatmap), leaderboards (week/30d/all, per course, opt-out), QR-verifiable certificates (idempotent claim, revoke/reissue, PDF, Open Badges 3.0 VC-JWT via `services/certificates`, [ADR 0006](adr/0006-certificates.md)), admin analytics | **Merged** (#22); `CERT_SIGNING_KEY` per env |
| 6 | Referral/affiliate codes, click + first-touch attribution, commission accrued from billing fulfilment (trigger, idempotent), append-only wallet ledger with hold period, withdrawals with TDS, four-eyes admin payout panel, Razorpay-Payouts-ready ([referrals](services/referrals.md), [ADR 0007](adr/0007-referrals-ledger.md)) | **Merged** (#24); payouts manual |
| 7 | Postgres rate limiting (PostgREST hook + web, [ADR 0008](adr/0008-postgres-rate-limiting.md)), CSP/security headers, advisor fixes + CI schema invariants, SEO (metadata, sitemap, robots, OG images, Course JSON-LD), error tracking (GlitchTip/Bugsink-compatible), single environment with health-gated deploy + auto/manual rollback ([ADR 0009](adr/0009-single-environment.md)), nightly encrypted backups, [launch checklist](operations/launch.md) | **Merged** (#25); single environment retargeted to test (#26) |

Each phase waits for Rishi's approval before the next starts.

## Merge-order hazard: duplicate migration version
Versions are taken: `20261219000100` cards (#13), `…000200` billing (#12), `…000300` llm_hub (#11), `…000500` agents,
`…000600` marketing (#17), `…000700` exams (#20), `20261220000100` hub credentials (#23), `…000500` achievements (#22), `…000700` referrals (#24), `…001000` hardening (Phase 7).
New migrations must use a later version. Deploy passes `--include-all` so lower versions merged later still apply
(every migration is idempotent and schema-scoped). CI fails on duplicate versions (`gen-schema.mjs --check`).

## Releases
Tag `main` (`vX.Y.Z`) → Release workflow creates the GitHub Release with generated notes; deploys do not depend on
tags. No tag exists yet. First release: **v0.1.0** (pre-production, test only), curated notes in
[releases/v0.1.0](releases/v0.1.0.md). Merged PRs carry no labels, so generated notes land under "Other changes":
paste the curated notes over them after tagging.

## Environments
One deployed environment, **test** (Rishi, 2026-12-20: build properly on test, production later): Supabase
`eavcyvnrwrgkcunjqaxx`, web on Vercel `ai-academy-sepia` deployed by the Deploy workflow once `WEB_HOST=vercel` +
`VERCEL_*` are set (until then Vercel serves a stale build). Steps: [Launch checklist](operations/launch.md).
`ai-academy-prod` exists but is not deployed to. Server deploys stay off (`DEPLOY_SERVER` unset).

**Parked (2026-12-20): production and the Oracle VM.** Consequences on test: web runs on Vercel with billing, exams and
certificates embedded in-process; anything long-running (notifications worker, LLM hub, agents worker, LLM grading)
is not running, so outbox rows stay `pending`, LLM-graded answers wait in staff review, and agents produce nothing.
Server docs ([Servers](operations/servers.md), [Agents worker](operations/agents-vm.md), ADR 0004) describe the
setup for when a server is switched on.

## Open items
- [ ] **Release blocker:** Vercel project `ai-academy` (serves `ai-academy-sepia`) is Git-connected to a different
      repository, `sagebold99-gif/Ai-academy`; its pushes overwrite production (last: 2026-12-21 13:07 UTC). Decide which
      repository is canonical; if this one, disconnect that Git link (Vercel → Settings → Git) so only Deploy ships.
- [ ] **Release blocker:** `VERCEL_TOKEN` secret missing on GitHub env `test`: every Deploy fails at the Vercel step
      after migrations + content publish succeed (run 50807418346). `/api/health` has no `release`, so the live build is
      not from this pipeline.
- [ ] Vercel project env `NEXT_PUBLIC_SUPABASE_URL` / `_PUBLISHABLE_KEY` still point at `dcqwtk…`; set the `eavcy…`
      values (inlined at build, so redeploy after).
- [ ] Supabase Auth dashboard per project: providers (Google needs a Google Cloud OAuth client), URL configuration,
      Magic Link + Confirm signup templates with the 6-digit code, custom SMTP before real users.
- [ ] `supabase/bootstrap_admin.sql` after first sign-in on each project.
- [ ] GHCR push `denied` for `ai-academy-web` / `ai-academy-notifications`: grant the repo Actions write access on each package.
- [ ] Single-environment switch (Rishi): [Launch checklist §1](operations/launch.md).
- [ ] Backups: nightly Backup fails until `BACKUP_AGE_RECIPIENT` (+ optional rclone remote) is set; then first run, restore drill.
- [ ] Error tracking host (GlitchTip or Bugsink) once a server exists; `ERROR_DSN`.
- [ ] (Parked) A server (any Ubuntu VPS via `infra/bootstrap.sh`; Oracle parked) for services, then `DEPLOY_SERVER=true`.
- [ ] LLM hub on Render (TEST): run `supabase/bootstrap_llm_hub.sql` (prints DB URL + `admin-console` key), Render Blueprint, Vercel `LLM_HUB_*`.
- [ ] Agents per environment: server `agents.env`,
      hub keys `admin-console`, `agents`, `exams-grader`; Vercel `LLM_HUB_*` ([llm-hub](services/llm-hub.md), [agents](operations/agents-vm.md)).
- [ ] Phase 4 per environment: `create role exams_app … in role exams_service` → `EXAMS_DB_URL` (server) or
      `EXAMS_DATABASE_URL` (Vercel, transaction pooler :6543); hub key `exams-grader` → `EXAMS_LLM_HUB_API_KEY` / `LLM_HUB_*`.
- [ ] Code answers are read, not run: pick a sandbox (Judge0 / Piston) before code-heavy certification exams (ADR 0005).
- [ ] Phase 5 per environment: `CERT_SIGNING_KEY` secret (required on production; optional on test, where credentials are unsigned without it).
- [ ] Phase 6: confirm TDS treatment with the CA (rate, threshold, deduct at payout vs credit, learner rewards as commission); adjust `/admin/referrals` settings if needed.
- [ ] Phase 6 follow-ups: RazorpayX payout automation + payout webhook; billing refunds calling `referrals.reverse_commission`; spend wallet credit at checkout; GST on registered affiliates' commission.
- [ ] Flagship course: Rishi reviews the content (decks, rubrics, final exam) and the coupon window (`FOUNDING10K` ends 2027-03-31; edit in Admin → Billing). Capstone/project grading needs the exams grader + hub key on the environment.
- [ ] Enable this docs site: Settings → Pages → Source "GitHub Actions", then repo variable `DOCS_PAGES=true`.
- [ ] Decide: close docs PRs #4 and #5 (superseded by this site; they still name the old test project `dcqwtk…`).

## Decision log
| Date | Decision |
|---|---|
| 2026-12-18 | Microservices monorepo over modular monolith ([ADR 0001](adr/0001-microservices.md)) |
| 2026-12-18 | Free tiers for dev/test; production on own servers; keep everything portable |
| 2026-12-18 | Free test web on Vercel Hobby until a server exists; no real payments there |
| 2026-12-19 | Test Supabase moved to `eavcyvnrwrgkcunjqaxx` (#10) |
| 2026-12-19 | Phase 3 (Razorpay) approved; LLM hub replaces the Bifrost plan (ADR 0002, #11) |
| 2026-12-19 | Agents on pg-boss; publish gate enforced in Postgres; nothing posts externally without approval (ADR 0003) |
| 2026-12-19 | Docs as code: VitePress site from `docs/`, CI drift check |
| 2026-12-19 | Exam rules in Postgres RPCs, stateless LLM grader, assignments = untimed exams ([ADR 0005](adr/0005-exam-engine.md)) |
| 2026-12-20 | Certificates/XP in Postgres RPCs; learner claims; stateless signer service; VC-JWT RS256 ([ADR 0006](adr/0006-certificates.md)) |
| 2026-12-20 | Referral money in an append-only ledger, accrued by a trigger on billing fulfilment; TDS at payout; manual four-eyes payouts ([ADR 0007](adr/0007-referrals-ledger.md)) |
| 2026-12-20 | One environment with health-gated deploys and rollback ([ADR 0009](adr/0009-single-environment.md)); it is `test` (eavcy + Vercel sepia) until Rishi moves to production |
| 2026-12-20 | Rate limits in Postgres (GCRA) at the PostgREST hook + web; static CSP over nonces to keep PPR ([ADR 0008](adr/0008-postgres-rate-limiting.md)) |
| 2026-12-19 | Services + Ollama + monitoring on Oracle free Arm VM; host-level edge Caddy; Beszel + Uptime Kuma ([ADR 0004](adr/0004-free-arm-host-edge-proxy.md), #18) |
| 2026-12-20 | Production and the Oracle VM parked; build everything on test first |
| 2026-12-20 | Flagship paid course + free course completion; Deploy publishes `supabase/seeds/*.sql` (#27) |
