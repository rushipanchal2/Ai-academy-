# ADR 0009: One environment with health-gated deploys and rollback
- Status: accepted (Rishi, 2026-12-20; supersedes the test → production split in [deploy](../deploy.md) history)
- Context: one operator, free tiers, and a test site that drifted (Vercel was not building from Git, so it served a
  stale build while the DB moved on). Two environments doubled setup (secrets, Supabase Auth, Razorpay, Vercel) without
  anyone using the first one.

## Decision
A single deployed GitHub environment, named by repository variable `DEPLOY_ENVIRONMENT` (default `test`). Rishi
first chose `ai-academy-prod`, then the same day: build properly on **test** (Supabase `eavcyvnrwrgkcunjqaxx`, Vercel
`ai-academy-sepia`), production later by switching the variable. Every merge to `main`: migrate
(forward-only), build web from that commit, deploy, wait until `/api/health.release` equals the commit SHA, else roll
web back automatically. A Rollback workflow returns code to any earlier commit; schema never rolls back.

## Alternatives considered (and why not)
- **Keep test + prod with approval**: the gate nobody looks at; costs double config and drifted in practice.
- **Vercel Git integration only**: no ordering with migrations, no health gate tied to our release, Vercel-only.
- **Preview deployments per PR as "test"**: would need a DB per PR (Supabase branching is paid).

## Consequences
- \+ One set of secrets; what's on `main` is what users see within minutes; rollback is one click.
- − No pre-production soak: CI (unit, RLS/SQL suite, build) and local `supabase start` e2e are the only gate.
- − Migrations must be expand/contract so the previous release keeps working (rollback target).
- − No sample data in the live DB: demos need real content.
- Revisit when there is paid traffic: add a short-lived staging DB per release candidate or Supabase branching.
