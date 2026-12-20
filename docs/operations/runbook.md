# Runbook

Short, action-first procedures. Alerts arrive on ntfy ([GitHub automation](../github.md)).

## Deploy failed (ntfy priority 5)
1. Open the failed Deploy run. Which job?
   - **migrate**: read the `supabase db push` error. Duplicate or out-of-order version → renumber the migration in a
     new PR. SQL error → fix forward with a new migration; never edit an applied one.
   - **Publish course content**: `could not translate host name "…@…pooler.supabase.com"` = libpq choking on an
     unescaped `@` in the password (fixed: the step now passes PG* variables). A SQL error names the seed file: fix the
     source in `content/`, `pnpm content:seed`, ship a new PR. "would delete exam questions that learners answered" is
     deliberate: restore the question or retire the exam. The web deploy is skipped until this step passes.
   - **image push `denied`**: GHCR package lacks Actions access for this repo (package → Settings → Manage Actions
     access → add repo with Write).
   - **SSH / compose**: check `SSH_KNOWN_HOSTS` matches the server, the `deploy` user is in the `docker` group, disk space.
   - **health check**: `docker compose -p ai-academy-<env> logs <service> --tail 200` on the server.
   - **"No edge proxy on the server"**: the server wasn't bootstrapped; run `infra/bootstrap.sh` ([Servers](servers.md)).
   - **`exec format error`**: image built for the wrong architecture. Service images are multi-arch; for `web` set the
     repository variable `SERVER_ARCH=arm64` on Oracle.
2. One environment (test): a failed health gate rolls web back automatically; migrations already applied stay
   (forward-only, expand/contract), so the previous release must keep working against the new schema.

## Roll back
- **Automatic:** a deploy whose health gate fails (new release not serving within 150 s) rolls web back itself; the run
  is red with "rolled back to …" in its summary. Fix forward.
- **Manual:** Actions → **Rollback** → commit SHA on `main` (from `git log` or the server's `releases.log`). Vercel:
  re-promotes that commit's deployment; server: repoints image tags, pulls first, `compose up --wait`.
- **Last resort, Vercel:** dashboard → Deployments → the good one → Promote. Server: edit `*_IMAGE` tags in
  `/opt/ai-academy/<env>/.env` (or `cp .env.prev .env`) and `docker compose up -d`.
- **Schema:** forward-only. Write a migration that undoes the change; keep it idempotent.

## "Too many requests" / 429
- From `/rest/v1/...` with code `RL429`: the PostgREST hook. Which bucket: `rest:<path>` or `rest:*`
  (`select * from ratelimit.policies order by bucket;`). Raise a limit: `update ratelimit.policies set max_requests = …
  where bucket = '…';` (effective immediately). Disable one: `enabled = false`.
- From web (sign-in "Too many attempts", checkout `rate_limited`, API 429): `app:*` buckets, same table.
- Everyone behind one IP is limited together (office NAT): check `TRUSTED_PROXY_HOPS` first; a wrong value keys
  every user to the proxy's IP. Logs show `rate limiter failed open` when Postgres was unreachable (limits skipped).
- Unblock a user now: `delete from ratelimit.buckets where key = '<their user id>';` (Data API buckets are keyed by
  user id; app buckets by HMAC, so clear the whole bucket: `delete … where bucket = 'app:…'`).

## Errors in production
Every server error is one JSON line (`"level":"error"`) in Vercel logs / `docker compose logs web`, and goes to
`ERROR_DSN` if set (GlitchTip or Bugsink). Users see a reference = Next's error `digest`; search logs for it.
CSP violations log as `csp violation` with the blocked URL: allowlist it in `apps/web/next.config.ts` if legitimate.

## Restore the database
[Backups & restore](backups.md).

## Sign-in broken
| Symptom | Cause |
|---|---|
| `400 provider is not enabled` | Google provider off in that Supabase project |
| Code email never arrives | built-in sender rate limit; wait or configure custom SMTP |
| Link lands on wrong host | Site URL / redirect URLs in Auth → URL configuration, or stale `NEXT_PUBLIC_SITE_URL` (rebuild) |
| Signed in but `/admin` → `/forbidden` | no `admin` row in `user_roles`: run `supabase/bootstrap_admin.sql` |

## Emails not sent
Check the outbox (see [notifications](../services/notifications.md#operating-it)). On the Vercel test the service
is not running, so `pending` rows are expected.

## Payment taken but no access
1. Razorpay Dashboard → Webhooks: event delivered with 200? If not, re-send it (idempotent).
2. `select status from billing.orders where razorpay_order_id = '…'`; `billing.webhook_events` for the event id.
3. Fulfilment is one transaction: if the order is `paid`, enrolment and invoice exist. If it is `created` with a
   captured payment, re-send the webhook; never insert rows by hand.

## Exam answers stuck in "Grading"
1. `/admin/exams` → **Run grader now**. The message says whether AI grading is configured.
2. `select grade_status, grade_tries, next_try_at, last_error from exams.answers where grade_status in ('queued','needs_review') order by next_try_at;`
   `hub 401/403` = wrong `LLM_HUB_API_KEY` (key needs `tier-smart,tier-code`); `hub 503` / 429 = free quotas exhausted, it backs off
   (max 1 h) and goes to `needs_review` after 5 tries.
3. Staff can always finish an attempt by hand: review page → **Save grade** per answer (audited). **Re-run AI grading** re-queues.
4. Attempts stuck `in_progress` past their deadline close on the next page load or worker tick (`select exams.expire_overdue();` as postgres).

## Certificate disputes, revocation, key rotation
- Wrong certificate / misconduct: `/admin/certificates` → search → **Revoke** with a reason (audited, reversible with
  **Reinstate**). `/verify/<code>` flips to "revoked" at once; cached PDFs/credentials expire within 5 minutes.
- Wrong printed name: learner fixes it on `/profile`, then an admin presses **Reissue** on `/admin/certificates`. The
  old code is revoked ("Reissued as AIA-…") and a new snapshot with the current name gets a new code (audited).
- "Claim" error `not_eligible`: `select achievements.eligibility('<user>', '<course>');` shows lessons done/total and
  each published exam's best % and pass.
- PDF or credential 502: check the `certificates` container (`/ready` shows `signing: true|false`); `credential?format=jwt`
  returns 501 when `CERT_SIGNING_KEY` is unset.
- Key rotation: set the new `CERT_SIGNING_KEY`, redeploy. JWTs signed with the old key no longer verify against
  `/api/certificates/issuer`; the verify page and JSON credential are unaffected.

## Referrals and payouts
- Paying a withdrawal: `/admin/payouts` → **Approve** (another admin if it is yours) → transfer the **Net** amount to
  the shown UPI ID / account (IMPS) with the `AIA-WD-…` reference → **Mark paid** with the bank UTR. Bounce or wrong
  VPA → **Failed** with a reason (money returns to the wallet; the payee updates details and requests again).
- "My referral wasn't credited": `select * from referrals.attributions where referred_user_id = '<buyer>';` (none =
  never bound: cookie lost or they had paid before), then `select referrals.accrue_for_order('<order>');` as postgres
  returns why (`unattributed`, `outside_window`, `referrer_inactive`, `duplicate`). Attributions are never added by hand.
- Accrual failures (listed on `/admin/payouts`): fix the cause, press **Re-run** (idempotent).
- Refund or chargeback on a referred order: **Reverse** the commission on `/admin/payouts` with the reason.
- Quarterly TDS: `/admin/payouts` → TDS this FY by quarter; per payee:
  `select user_id, sum(amount_paise), sum(tds_paise) from referrals.withdrawals where status = 'paid' and fy = '<FY>' group by 1;`

## Supabase project paused (free tier)
Dashboard → project → Restore. Takes a few minutes; then re-run the last Deploy if migrations were pending.

## Secret leaked
Rotate at the source (Supabase DB password, Razorpay key, HMAC secret, SSH key, Vercel token), update the GitHub
environment secret (and the Vercel env for web), re-run Deploy (renders a fresh `.env`). The repo is public: assume anything pushed is compromised, even if
force-pushed away.

## Agents not drafting (ntfy "[agents] …")
1. `/admin/agents` → Runs: `skipped` with `paused`, `daily cap reached` or `no healthy route` is expected behaviour.
2. `no healthy route` / "No free LLM route": every free quota for `tier-content` is spent or cooling down; check
   `/admin/llm-hub`. It recovers at the provider's daily reset; add a provider key to widen the pool.
3. "LLM hub not ready": on the server `docker compose ps` and `docker compose logs <env>-llm-hub --tail 200`.
4. `news-fetch failing`: a feed moved or blocks bots; disable it under News sources, fix the URL in a migration.
5. Plans stuck in `generating` are re-queued after 30 min by `ops`; `failed` plans have a Retry button.

## Server alerts (ntfy from the watchdog, Beszel or the Uptime workflow)
| Alert | First move |
|---|---|
| `Disk NN%` | `docker system prune -af` (old image tags), `sudo journalctl --vacuum-size=200M`; Ollama models: `docker exec ai-academy-host-ollama-1 ollama rm <model>` |
| `Memory NN%` | Beszel → containers tab: which one? Ollama with a 7B model loaded is the usual cause; lower `OLLAMA_MEM_LIMIT` or use the 4B model |
| `Containers down` | `docker ps -a`, then `docker logs <name> --tail 100`; env stacks: `cd /opt/ai-academy/<env> && docker compose up -d` |
| `Endpoint down` (GitHub uptime) and no watchdog alerts | the VM itself is gone or unreachable: Oracle console → instance state. **Stopped/terminated** (idle reclaim) → start it, or recreate it from cloud-init, then run Infra + Deploy. Check the security list still allows 80/443 |
| TLS errors on `*.sslip.io` | Let's Encrypt rate limit or DNS. `docker logs edge`; move to a real domain by changing the `*_DOMAIN` variables |
| Monitoring UI shows the 503/401 page | `MONITOR_PASSWORD` unset or wrong; re-run Infra after setting it |

Host stack by hand: `ssh ubuntu@<ip>`, `sudo -iu deploy`, `/opt/ai-academy/host/bin/host-up.sh` (idempotent).
