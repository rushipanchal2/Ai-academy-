# Launch checklist

Single environment (`production`, Supabase `ai-academy-prod` `svspqgjnfktwywpcgcta`, Mumbai). Order matters: each
block assumes the previous one. ✅ = automated by the pipeline once configured.

## 1. Switch to the single environment (Rishi, ~30 min)
1. **GitHub → Settings → Environments**: open `production`; remove required reviewers; deployment branches = `main`.
   Delete `test`.
2. **Supabase `ai-academy-prod`** → Connect → Session pooler URI (password filled) → secret `SUPABASE_DB_URL`.
   Secret `INTERNAL_HMAC_SECRET` = `openssl rand -hex 32` (also keys the rate limiter).
3. **Vercel** (project serving the site): Settings → Git → disconnect (or Ignored Build Step `exit 0`);
   Settings → Environment Variables (Production): `NEXT_PUBLIC_SUPABASE_URL=https://svspqgjnfktwywpcgcta.supabase.co`,
   `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (prod project's publishable key), `NEXT_PUBLIC_SITE_URL` (the public URL),
   `APP_ENV=production`, `INTERNAL_HMAC_SECRET` (same as GitHub), and the billing/exams/certs vars you use
   ([deploy.md](../deploy.md#web-on-vercel-what-lives-where)). Account → Tokens → create token.
4. **GitHub `production` env**: secret `VERCEL_TOKEN`; variables `WEB_HOST=vercel`, `VERCEL_ORG_ID`,
   `VERCEL_PROJECT_ID`, `SITE_URL` (same as `NEXT_PUBLIC_SITE_URL`). Unset `SEED_SAMPLE_DATA`.
5. **Supabase Auth (prod project)**: URL configuration → Site URL = `SITE_URL`, redirect URLs `SITE_URL/auth/callback`,
   `SITE_URL/auth/confirm`; Email OTP on; Magic Link template showing the 6-digit token (see README); Google
   provider if wanted (needs a Google OAuth client with `https://svspqgjnfktwywpcgcta.supabase.co/auth/v1/callback`).
6. Actions → **Deploy** → Run workflow (or merge anything). ✅ migrations, build, deploy, health gate.
7. Sign in, then run `supabase/bootstrap_admin.sql` in the prod SQL editor with your email.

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
