# Roadmap and status

Single unified SaaS for the AI Academy: users and RBAC, Razorpay payments with GST invoices, LMS, exams and
certificates, referrals and payouts. Stack: Next.js (App Router, TypeScript), Tailwind + shadcn/ui, Supabase
(Postgres + RLS + Auth), Razorpay, Cloudflare Stream or Bunny, Resend, Vercel / Docker.

Each phase ships migration → server actions / API → UI → verification checklist, and the next phase starts only
after the owner approves the current one.

_Last updated: 2026-12-18_

## Phases
| Phase | Scope | Status |
|---|---|---|
| P1 | Auth (email OTP, Google), RBAC (student, instructor, admin, affiliate), profiles (GSTIN, state), admin shell, audit log | Merged (PR #1). Migrations applied to `ai-academy-dev`. Awaiting owner testing on the test deploy. |
| P2 | Course builder, modules, video player, live session links, assignments, progress tracking | Waiting for approval |
| P3 | Razorpay checkout, HMAC-verified webhooks, coupons, 18% GST invoice PDFs | Not started |
| P4 | Timed MCQ exams, coding / AI assessments, auto-evaluation | Not started |
| P5 | Scoring dashboard, leaderboards, QR-verifiable certificates | Not started |
| P6 | Referral codes, commission ledger, wallet credits, payout approvals | Not started |
| P7 | Hardening, rate limiting, production deploy | Not started |

## Environments
| Environment | Web | Database / Auth | Status |
|---|---|---|---|
| Local | `pnpm dev` | any Supabase project | see README |
| Free test | Vercel Hobby, see [deploy-vercel-test.md](deploy-vercel-test.md) | `ai-academy-dev` | being set up |
| Server test / production | Docker + Caddy over SSH, see [deploy.md](deploy.md) | `ai-academy-dev` / `ai-academy-prod` | not set up (needs a server, domain and GitHub environment secrets) |

Vercel Hobby is for non-commercial use. Before Razorpay goes live (P3 in production), move the web app to the
server path or a paid Vercel plan.

## Open follow-ups
- [ ] Deploy workflow: `notifications-image` push to GHCR fails with `denied` (run 50258326919). Likely the
      package `ai-academy-notifications` is not linked to this repo or Actions lacks write access to it
      (GitHub → package settings → Manage Actions access). Blocks only the server path.
- [ ] Migration: revoke `EXECUTE` on trigger functions `handle_new_user`, `handle_user_email_change`,
      `audit_profile_update` from `authenticated` (Supabase advisor; not exploitable but noisy).
- [ ] Index `user_roles.granted_by` (advisor, minor).
- [ ] Supabase Auth dashboard settings per project (URL config, email templates): see
      [deploy-vercel-test.md](deploy-vercel-test.md#supabase-settings-ai-academy-dev-dashboard).
- [ ] Google OAuth client in Google Cloud, then enable the Google provider in Supabase.
- [ ] Custom SMTP (Resend) for Supabase Auth emails before inviting real users.
- [ ] Run `supabase/bootstrap_admin.sql` for the owner's account after first sign-in.
- [ ] Notifications service has no free host in the Vercel test setup; welcome emails stay in `notify.outbox`.
- [ ] Branch `feat/p1-auth-rbac-admin` (superseded P1 attempt): keep until the owner has tested in test and production.

## Decision log
- 2026-12-18: P1 kept from PR #1 (monorepo, `audit_log`); the parallel P1 branch was not merged.
- 2026-12-18: Free test environment on Vercel Hobby against `ai-academy-dev` until a server and domain exist.
