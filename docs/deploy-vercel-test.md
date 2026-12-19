# Free test environment: Vercel Hobby + Supabase free

A zero-cost preview of `apps/web` for clicking through each phase before the server-based pipeline in
[deploy.md](deploy.md) is set up. It runs only the web app; `services/notifications` is not deployed here, so
`notify.outbox` rows stay `pending` and no welcome emails go out beyond Supabase Auth's own emails.

| | |
|---|---|
| Host | Vercel Hobby (free, personal and non-commercial use only; move to the server path or Vercel Pro before taking payments) |
| Database / Auth | Supabase `ai-academy-dev` (`dcqwtkahhvyiguhbsack`, ap-south-1, free tier) |
| Branch | `main` → production deployment of the Vercel project; other branches → preview deployments |
| URL | `https://<vercel-project>.vercel.app` (fill in below once created) |

Live URL: _not yet deployed_

## Vercel project settings
Import `rushipanchal2/Ai-academy-` at https://vercel.com/new (the Vercel GitHub app needs access to this repo only).

| Setting | Value |
|---|---|
| Framework preset | Next.js |
| Root Directory | `apps/web` (keep "Include files outside the root directory" on: the build needs `packages/shared`) |
| Build Command | `cd ../.. && turbo run build --filter=@academy/web` (builds `@academy/shared` first via `^build`) |
| Install Command | default (pnpm, detected from `pnpm-lock.yaml`) |
| Output Directory | default |
| Node.js | 22.x |

`output: "standalone"` in `next.config.ts` is for the Docker image; Vercel ignores it.

### Environment variables (Production and Preview)
All three are public (inlined at build time); RLS is the security boundary. Never add the service-role key.

| Name | Value |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | `https://dcqwtkahhvyiguhbsack.supabase.co` |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | `sb_publishable_h_0faX3AtnpdzJxlJl0nnA_GCTv82uY` |
| `NEXT_PUBLIC_SITE_URL` | `https://<vercel-project>.vercel.app` (production alias; changing it needs a redeploy) |

Preview deployments get their own URLs but still use `NEXT_PUBLIC_SITE_URL` for auth redirects, so the email
link always lands on the production alias. Use the 6-digit code to test sign-in on a preview URL.

## Supabase settings (ai-academy-dev dashboard)
Auth settings are not in the migrations; set them once in the dashboard.

1. **Authentication → URL Configuration**
   - Site URL: `https://<vercel-project>.vercel.app`
   - Redirect URLs: `https://<vercel-project>.vercel.app/auth/callback`, `https://<vercel-project>.vercel.app/auth/confirm`,
     and `http://localhost:3000/**` for local dev.
2. **Authentication → Emails → Templates**: the app asks for a 6-digit code (`verifyOtp`) and also accepts the link
   (`/auth/confirm?token_hash=…`). Both the **Magic Link** template (existing users) and the **Confirm signup**
   template (first sign-in creates the user) need:
   ```html
   <h2>Your AI Academy sign-in code</h2>
   <p>Enter this code: <strong>{{ .Token }}</strong></p>
   <p>Or <a href="{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email">sign in with this link</a>.</p>
   ```
3. **Authentication → Sign In / Providers**: Email on. Google stays off until a Google Cloud OAuth client exists
   (the Google button will error until then).

Free-tier limits that matter for testing: Supabase's built-in email sender allows only a few auth emails per hour
and is meant for testing. Add a custom SMTP (Resend) before inviting real users. Free Supabase projects pause after
a week without activity; restore from the dashboard.

## Smoke test after each deploy
1. `GET /api/health` → 200.
2. Anonymous `/dashboard` → redirected to `/login?next=/dashboard`.
3. Sign up with a new email: code arrives, wrong code rejected, right code lands on `/dashboard`.
4. `profiles` row and `student` role exist; `audit_log` has `user.signed_up`.
5. Sign out, sign in again with a fresh code.
6. Optional: run `supabase/bootstrap_admin.sql` for your email, then check `/admin`.

## Rollback
Vercel dashboard → Deployments → pick the previous production deployment → Promote. Schema changes are not
rolled back by this; migrations stay forward-only.
