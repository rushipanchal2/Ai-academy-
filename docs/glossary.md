# Glossary

| Term | Meaning here |
|---|---|
| BFF | Backend-for-frontend: `apps/web` server code (RSC, server actions, route handlers) that fronts the private services |
| DAL | Data Access Layer, `apps/web/src/lib/auth/dal.ts`: the one place cookies become an identity |
| Outbox | `notify.outbox` (and future per-service outboxes): rows written in the producer's transaction and delivered by a worker |
| Service role (ours) | A NOLOGIN Postgres role per service (`notifications_service`, …). Not Supabase's `service_role` key, which we never use |
| Publishable key | Supabase's public client key (`sb_publishable_…`); safe in browsers because RLS is the boundary |
| RLS | Postgres Row Level Security; every table has it on |
| `SECURITY DEFINER` RPC | Postgres function that runs as its owner; our pattern for privileged writes, always re-checking the caller |
| Preview lesson | Lesson readable without enrolment (`lessons.is_preview`) |
| Path | Learning path: ordered set of courses |
| Attribution | Phase 6: the one-time binding of a referred user to a referrer (`referrals.attributions`), first touch |
| TDS | Tax deducted at source on commission payouts (Income-tax Act 2025 s.393, ex-194H); deducted at withdrawal |
| UTR | Bank transfer reference recorded when an admin marks a payout paid |
| Card deck | Lesson kind `cards`: JSON `CardDeck` rendered as swipeable infographic cards |
| Place of supply | GST rule deciding CGST + SGST (same state as seller) vs IGST (other state) |
| Paise | Integer minor unit of INR; all money is stored in paise |
| FY | Indian financial year (Apr–Mar); invoice numbers are gapless per FY |
| LLM hub | `services/llm-hub` (PR #11): our provider-agnostic LLM gateway with free-tier routing |
| Alias / tier | LLM hub route name (`tier-free`, `tier-content`, `tier-private`, …) mapped to a provider chain |
| Gate (G0–G4) | Human approval points in the agent-run operating model (news, lesson plan, content pack, grading, money) |
| ntfy | Push-notification service used for CI/deploy/security alerts to the operator's phone |
| `ci-ok` | The single required status check that aggregates all CI jobs |
