# Launch checklist

The single environment is **`test`** for now (Supabase `eavcyvnrwrgkcunjqaxx`, Vercel `ai-academy-sepia`); production
waits (Rishi, 2026-12-20). ✅ = automated by the pipeline once configured.

## 1. Green Deploy + live web on test (Rishi, ~20 min)
1. **GitHub → Settings → Environments → `test`**: no required reviewers; deployment branches = `main`.
   (Leave `production` as is; nothing deploys there.) Repository variable `DEPLOY_ENVIRONMENT` unset or `test`.
2. **Vercel → ai-academy-sepia**: Settings → Git → disconnect (or Ignored Build Step `exit 0`) so only the pipeline
   builds. Settings → General: note **Project ID**; team/account settings: **Team ID** (or `vercel link` →
   `.vercel/project.json`). Account → Tokens → create `VERCEL_TOKEN` scoped to that team.
   Environment Variables → **Production** (the `vercel.app` URL is the project's production target): keep the test
   Supabase values (`NEXT_PUBLIC_SUPABASE_URL=https://eavcyvnrwrgkcunjqaxx.supabase.co`, publishable key),
   `NEXT_PUBLIC_SITE_URL=https://ai-academy-sepia.vercel.app`, `APP_ENV=test`, and add `INTERNAL_HMAC_SECRET`
   (`openssl rand -hex 32`; also keys the rate limiter) plus any billing/exams/certs vars you already use.
3. **GitHub `test` env**: secret `VERCEL_TOKEN`; variables `WEB_HOST=vercel`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`,
   `SITE_URL=https://ai-academy-sepia.vercel.app`, `SEED_SAMPLE_DATA=true`. `SUPABASE_DB_URL` is already set
   (Deploy was green on test before); re-check it if migrate fails. Template: `docs/secrets/test.*.env`.
4. **Supabase eavcy → Auth → URL configuration**: Site URL + redirect URLs `…/auth/callback`, `…/auth/confirm` on
   `https://ai-academy-sepia.vercel.app` (already done if sign-in works today).
5. Actions → **Deploy** → Run workflow. ✅ migrations (incl. Phase 4–7), sample seed, course content publish (`supabase/seeds/*.sql`, #27), Vercel build, health gate.
   Check `https://ai-academy-sepia.vercel.app/api/health` shows the commit SHA, and `/news`, `/referrals`, `/verify` load.
6. Optional: Actions → **Rollback** with the previous SHA to rehearse, then Deploy again.

## Moving to production later
Fill `production` env vars/secrets (templates `docs/secrets/production.*.env`, Supabase `svspqgjnfktwywpcgcta`),
Vercel or server for web, Auth URLs on that project, then set `DEPLOY_ENVIRONMENT=production` and run Deploy.
Sample data is refused there.

## 2. Before real users
- [ ] Custom SMTP in Supabase Auth (Resend) — the built-in sender allows a few emails per hour.
- [ ] `ERROR_DSN` (GlitchTip/Bugsink project DSN) in Vercel env; trigger a test error, see it arrive.
- [ ] Backups: `BACKUP_AGE_RECIPIENT` set, one manual Backup run green, one restore drill ([Backups](backups.md)).
- [ ] `UPTIME_URLS` repo variable includes `SITE_URL/api/health`; ntfy alert received.
- [ ] Supabase Security Advisor: zero errors (CI asserts RLS, pinned `search_path`, no API-callable trigger functions).
- [ ] Rate limits: `select * from ratelimit.policies;` reviewed; hook registered:
      `select setconfig from pg_db_role_setting s join pg_roles r on r.oid = s.setrole where rolname = 'authenticator';`
- [ ] Rollback drill: Actions → Rollback with the previous commit SHA; site serves it; Deploy forward again.
- [ ] Content: publish real courses (no sample seed in production).

## 3. Before taking money
- [ ] Self-hosted web (Vercel Hobby is non-commercial): server via `infra/bootstrap.sh`, `DEPLOY_SERVER=true`,
      `SERVER_PROFILES=web,…`, `DOMAIN`; then `WEB_HOST` unset.
- [ ] Razorpay KYC + live keys, webhook `https://<DOMAIN>/api/webhooks/razorpay`, `ALLOW_LIVE_PAYMENTS=true`,
      seller GSTIN/state/address ([billing.md](../billing.md)).
- [ ] `CERT_SIGNING_KEY` set; CA confirms TDS settings for referrals.
- [ ] Search Console: verify domain, submit `SITE_URL/sitemap.xml` (robots.txt allows indexing only when `APP_ENV=production`).
