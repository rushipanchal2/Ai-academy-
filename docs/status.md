# Project status and plan

Living document: update it in the same PR as any change to scope, environments or phase state.
Last updated: 2026-12-18.

## Phases
| Phase | Scope | State |
|---|---|---|
| 1 | Auth (email OTP, Google), RBAC (student, instructor, admin, affiliate), profiles, admin shell, notifications outbox | Merged (#1). Awaiting manual Supabase setup below and Rishi's sign-off. |
| 2 | LMS v1: catalog, learning paths, lesson player, quizzes, progress | Open PR #3. |
| 3 | Razorpay checkout and webhooks, GST invoices, paid enrollment | Not started. Proposed next after Phase 2. |
| 4–7 | Exams, certificates, referrals / affiliate payouts, course builder, video provider (Cloudflare Stream or Bunny) | Order not agreed yet. Each phase waits for Rishi's approval. |

## Environments
| Environment | Supabase project | Migrations | App hosting |
|---|---|---|---|
| test / dev | ai-academy-dev `dcqwtkahhvyiguhbsack` | `20261218000100`, `20261218000200` applied 2026-12-18 and recorded in CLI history, so `supabase db push` is a no-op until a new migration lands | Not live yet. Free Vercel test deploy in progress. |
| production | ai-academy-prod `svspqgjnfktwywpcgcta` | Not checked | Not live. VPS + Compose path in [deploy.md](deploy.md). |

Access check on ai-academy-dev (2026-12-18, rolled back, no data left): signup creates profile + `student` role + welcome outbox row;
students can't self-suspend, self-grant, write the audit log or edit other profiles; admins can't revoke their own admin role or
self-suspend; suspended users can't edit or use roles; anon is denied.

## Open items
- [ ] Supabase dashboard on each project: Email OTP + Google providers, URL configuration, Magic Link template, optional
      Custom Access Token hook (steps in the README Setup section).
- [ ] Run `supabase/bootstrap_admin.sql` after first sign-in to create the first admin.
- [ ] Deploy workflow: the first run on `main` (after #2) failed pushing `ai-academy-notifications` to GHCR (`denied`), so test
      and production were skipped. Likely package permissions for this repo's Actions; not confirmed.
- [ ] Deploy workflow needs the environments, variables, secrets and server listed in [deploy.md](deploy.md).
- [ ] Security follow-up migration: `handle_new_user`, `handle_user_email_change` and `audit_profile_update` are still
      executable by `authenticated` (Supabase advisor 0029). Calling them directly errors, so nothing is exposed, but revoke
      `execute ... from authenticated`. Number it after the last merged migration (after #3's `…000300` if that merges first)
      so `supabase db push` doesn't see an out-of-order version.
- [ ] Minor: index `user_roles.granted_by` (advisor 0001).
- [ ] Branch `feat/p1-auth-rbac-admin` (superseded Phase 1 attempt) is kept until Rishi has tested in test and production; delete after.
