# Backups & restore

Supabase free has no downloadable backups or PITR, so we take our own. RPO = 24 h (nightly), RTO ≈ 30 min (new
project + restore + repoint env). Revisit (Supabase Pro PITR or WAL-G on own Postgres) once there are paying users.

## What runs
[`.github/workflows/backup.yml`](../../.github/workflows/backup.yml), daily 03:00 IST and on demand:
`supabase db dump` → `roles.sql`, `schema.sql`, `data.sql` (`--use-copy --data-only`, includes `auth.users`),
migration history → `tar.gz` → **age-encrypted** to `BACKUP_AGE_RECIPIENT` → 14-day workflow artifact, plus an
off-site copy kept 35 days if `RCLONE_CONFIG` + `BACKUP_REMOTE` are set. The repo is public: the job refuses to run
without a recipient key, and nothing unencrypted leaves the runner. `ratelimit.buckets` (unlogged, disposable) is skipped.

Not covered: Storage objects (none used yet: certificates/invoices are rendered on demand), Auth dashboard settings,
LOGIN passwords of service users (`billing_app`, `exams_app`, …), Vercel/GitHub config. Those are in
[deploy.md](../deploy.md) and recreated by hand.

## One-time setup
```bash
age-keygen -o academy-backup.key        # keep OFFLINE (password manager + USB); prints the public key age1…
gh variable set BACKUP_AGE_RECIPIENT --env production --body 'age1…'
# optional off-site (Cloudflare R2 free 10 GB, Backblaze B2, Google Drive…):
rclone config                           # create remote e.g. "r2", then:
gh secret set RCLONE_CONFIG --env production < ~/.config/rclone/rclone.conf
gh variable set BACKUP_REMOTE --env production --body 'r2:academy-backups'
```
Then Actions → Backup → Run workflow, and check the artifact appears.

## Restore (drill quarterly into a scratch project)
```bash
gh run download <run-id> -n backup-<stamp>.tar.gz.age          # or rclone copy from BACKUP_REMOTE
age -d -i academy-backup.key backup-<stamp>.tar.gz.age | tar -xz -C restore/
cd restore && sha256sum -c SHA256SUMS
psql --single-transaction -v ON_ERROR_STOP=1 \
  -f roles.sql -f schema.sql -c 'SET session_replication_role = replica' -f data.sql \
  -f history_schema.sql -f history_data.sql \
  --dbname "<session pooler URI of the target project>"
```
After a restore into a new project: re-create LOGIN passwords for service users, re-register the rate-limit hook
(re-run `20261220001000_phase7_hardening.sql`, idempotent), redo Auth settings, then repoint `SUPABASE_DB_URL`,
Vercel env and the `*_DB_URL` secrets. Common errors (`supabase_admin` owner lines, PG version settings) and fixes:
[Supabase backup/restore guide](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore).
Verify with `select count(*) from auth.users;` and a sign-in.
