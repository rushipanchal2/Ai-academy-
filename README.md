# AI Academy

Next.js 16 (App Router, Cache Components) · TypeScript · Tailwind v4 · shadcn/ui primitives · Supabase (Postgres + RLS + Auth).

## Phase status

| Phase | Scope | State |
|---|---|---|
| P1 | Auth, RBAC, profiles, admin shell | **this branch** |
| P2–P7 | LMS, payments, exams, scoring, referrals, hardening | pending approval |

## Setup

```bash
cp .env.example .env.local   # fill the publishable key
npm install
npm run dev
```

### Supabase dashboard config (not reachable via SQL/MCP)

1. **Auth > URL Configuration**: Site URL = `NEXT_PUBLIC_SITE_URL`; add `http://localhost:3000/**` and your Vercel preview pattern to Redirect URLs.
2. **Auth > Email Templates** (token-hash flow, works cross-device):
   - Confirm signup: `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email&next=/dashboard`
   - Reset password: `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery`
   - Magic link / email change: same pattern with `type=magiclink` / `type=email_change`.
3. **Auth > Providers > Email**: confirm email ON; minimum password length 10.
4. Configure custom SMTP (Resend) before real users: the default sender is rate-limited.

### Bootstrap the first admin

Sign up normally, then once in the SQL editor:

```sql
insert into public.user_roles (user_id, role)
select id, 'admin' from auth.users where email = 'you@example.com'
on conflict do nothing;
```

After that, roles are managed only through `/admin/users` (`admin_set_role` RPC).

## Architecture (P1)

- **Roles**: `user_roles(user_id, role)` many-to-many on enum `app_role` (student, instructor, admin, affiliate). Signup trigger grants `student`. Roles are never read from user metadata.
- **AuthZ source of truth = DB, not JWT**. `private.has_role()` (SECURITY DEFINER, not exposed via PostgREST) backs RLS; the app reads roles per request (React `cache`). Revocation is effective on the next request. Trade-off: one extra indexed lookup per request vs. stale-up-to-1h JWT claims. A custom access token hook can be added later for edge-only checks.
- **Writes to privileged state** (roles, suspension) go only through `admin_set_role` / `admin_set_suspended` RPCs: admin check inside the transaction, last-admin guard under an advisory lock, audit row in the same transaction.
- **Profiles**: column-level `GRANT UPDATE` limits users to `full_name, headline, bio, avatar_url, phone`; email/suspension/timestamps are not writable by clients. CHECK constraints mirror the Zod schemas.
- **Audit log**: append-only (no insert/update/delete grants or policies); written by triggers and SECURITY DEFINER functions only. Role grants/revokes are audited by trigger regardless of code path.
- **Proxy** (`src/proxy.ts`): refreshes the session and does an optimistic authn redirect. It is not the authz boundary; layouts/pages call `requireRole`, server actions re-check, RLS enforces data access.
- **Redirects**: `next` params pass through `safeNext()` (same-origin absolute paths only). Auth email links are built from `NEXT_PUBLIC_SITE_URL`, never the Host header.

## Migrations

`supabase/migrations/*` are idempotent and already applied to `ai-academy-dev`.
