## What & why
<!-- One paragraph. Link the issue: Closes #123 -->

## How to verify
- [ ] 

## Checklist
- [ ] Migrations are idempotent, forward-only, and have RLS on every new table
- [ ] Every new route/action checks auth + role and Zod-parses input
- [ ] Payment / certificate / exam / payout paths stay idempotent (txn + idempotency key)
- [ ] No secrets, service-role keys, or real user data in code, fixtures, or screenshots
- [ ] Docs / env tables updated (`docs/deploy.md`) if config changed
