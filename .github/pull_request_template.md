## What & why
<!-- One paragraph. Link the issue: Closes #123 -->

## How to verify
- [ ] 

## Checklist
- [ ] Migrations are idempotent, forward-only, and have RLS on every new table
- [ ] Every new route/action checks auth + role and Zod-parses input
- [ ] Payment / certificate / exam / payout paths stay idempotent (txn + idempotency key)
- [ ] No secrets, service-role keys, or real user data in code, fixtures, or screenshots
- [ ] Docs updated in this PR (`docs/`; map in `docs/contributing/docs.md`), or label `docs-not-needed` + reason
- [ ] Migration changed → `pnpm --filter @academy/docs schema` run and `docs/reference/schema.md` committed
- [ ] Env/secret changed → `docs/deploy.md` tables and `docs/secrets/*.env` templates updated
