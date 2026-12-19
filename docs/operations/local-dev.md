# Local development

Needs Docker, Node 22, pnpm 10 (`corepack enable`). Nothing touches a hosted project.

```bash
pnpm install
npx supabase start            # Postgres, Auth, PostgREST, Mailpit; applies migrations + seed
cp apps/web/.env.example apps/web/.env.local
#   NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321
#   NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<publishable key printed by supabase start>
pnpm --filter @academy/shared build
pnpm --filter @academy/web dev            # http://localhost:3000
```
Sign in with any email; the code arrives in Mailpit (http://127.0.0.1:54324). Make yourself admin with
`supabase/bootstrap_admin.sql` (edit the email) via `psql postgresql://postgres:postgres@127.0.0.1:54322/postgres -f …`.
Behind a proxy that blocks `public.ecr.aws`: `export SUPABASE_INTERNAL_IMAGE_REGISTRY=docker.io`.

## Everyday commands
| Command | Does |
|---|---|
| `pnpm lint` / `typecheck` / `test` / `build` | all workspaces via Turborepo (cached) |
| `DATABASE_URL=postgresql://… pnpm test:db` | migrations applied **twice** to vanilla Postgres + Supabase stub, seed, every `supabase/tests/NN_*_test.sql`. Never point it at a hosted project |
| `npx supabase db reset` | wipe and re-seed local |
| `npx supabase migration new <name>` | new migration (then check the version prefix is unique) |
| `npx supabase gen types typescript --local > apps/web/src/lib/database.generated.ts` | refresh DB types |
| `docker compose up --build` | web + notifications as containers against your Supabase |
| `pnpm --filter @academy/docs dev` | this docs site with hot reload (`http://localhost:5173/ai-academy-/`) |
| `pnpm --filter @academy/docs schema` | regenerate [schema reference](../reference/schema.md) after a migration change |

## Branches and PRs
`feature/<name>` (humans) or `claude/<topic>` (agents) → PR to `main` → squash merge. `ci-ok` is the single required
check. Fill the PR template, including the docs item. See [Keeping docs current](../contributing/docs.md).
