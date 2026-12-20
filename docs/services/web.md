# web (`apps/web`)

Next.js 16 App Router (Cache Components on), React Server Components, Tailwind v4, shadcn/ui. UI **and** BFF: the only
public container. Built as `output: "standalone"` for Docker (`node server.js`); Vercel ignores that setting.

> Next 16 differs from older training data (e.g. `middleware.ts` is `proxy.ts`). Read
> `node_modules/next/dist/docs/` before changing framework-level code (see `apps/web/AGENTS.md`).

## Layout
| Path | What |
|---|---|
| `src/proxy.ts`, `src/lib/supabase/proxy.ts` | session refresh, anonymous redirect (UX only) |
| `src/lib/auth/dal.ts` | `getSessionUser`, `requireUser`, `requireRole`: the only cookie → identity path |
| `src/lib/action.ts` | `action({ schema, roles }, handler)`: every server action |
| `src/lib/validation/*` | Zod schemas per area (auth, profile, admin, lms) |
| `src/lib/supabase/{server,client}.ts` | SSR and browser clients (publishable key only) |
| `src/lib/lms/*` | catalog reads (`"use cache"`, tag `catalog`), learner queries, formatting |
| `src/lib/database.generated.ts` | `supabase gen types` output; `database.types.ts` re-exports helpers |
| `src/app/(site)` | public pages: landing, `/courses`, `/courses/[slug]`, `/paths/[slug]` |
| `src/app/(app)` | signed-in: `/dashboard`, `/profile`, `/admin/*` (users, audit, courses, `llm-hub`) |
| `src/app/learn/[course]/[lesson]` | lesson player (video, markdown, labs, quizzes) |
| `src/app/auth/{callback,confirm,signout}` | OAuth code exchange, OTP link confirm, sign-out |
| `src/app/api/health`, `src/app/api/me` | liveness, current user JSON |

Billing (Phase 3) adds `/checkout/[slug]`, `/billing`, `/admin/billing`, `/api/webhooks/razorpay`, `/api/invoices/[id]`, and
`src/lib/billing/client.ts` (signed calls, or the embedded billing app when `BILLING_URL` is unset).
Exams (Phase 4) adds `/exams/[examId]` (rules + attempts), `/exams/[examId]/attempt/[attemptId]` (timed runner or
result), `/admin/exams` (list, create, JSON question editor, attempts, per-answer review/override), an Assessments
section on course pages and an Exams card on the dashboard. All exam reads/writes are `public.exam_*` RPCs with the
user's JWT (`src/app/exams/actions.ts`); `src/lib/exams/grading.ts` only nudges the grader.
Phase 5 adds `/progress` (XP, rank, streak, heatmap, per-course progress + certificate claim), `/leaderboard`,
public `/verify` + `/verify/[code]`, `/api/certificates/{[code]/pdf,[code]/credential,issuer}`, `/admin/certificates`,
`/admin/analytics`, a standing card on the dashboard, `src/app/achievements/actions.ts` and
`src/lib/achievements/certificates.ts` (signed calls, or the embedded certificates app when `CERTIFICATES_URL` is unset).
Phase 6 adds `/r/[code]` (click + `aia_ref` cookie), `/referrals`, `/admin/payouts`, `/admin/referrals`,
`src/app/referrals/actions.ts`, and `src/lib/referrals/attribution.ts` (`bindReferralFromCookie`, called after a
successful sign-in in `auth/callback`, `auth/confirm` and the OTP action). See [referrals](referrals.md).
`src/components/cards/*` renders card-deck lessons (`lesson_kind = 'cards'`) from `@academy/shared/cards`;
course content source lives in `content/courses/*` and compiles to `supabase/seeds/*.sql` (`pnpm content:seed`).
Phase 7 adds `src/lib/security/{rate-limit,client-ip}.ts` (`rateLimit`, `limitRoute`, `action({ limit })`),
`src/instrumentation.ts` + `src/lib/observability/report.ts` (error capture), `/api/client-errors`, `/api/csp-report`,
security headers/CSP in `next.config.ts`, and SEO: `robots.ts` (indexable only with `APP_ENV=production`), `sitemap.ts`,
`opengraph-image.tsx` (site + per course), `manifest.ts`, `src/lib/seo/site.ts` (Course / Organization JSON-LD).
`/api/health` now returns `release` (commit SHA inlined at build) for the deploy health gate. See
[security](../architecture/security.md#rate-limiting-phase-7-adr-0008).

## Caching
Published catalog metadata is read through a bare PostgREST client inside `"use cache"` and tagged `catalog`;
publishing calls `updateTag("catalog")`. Anything user-specific is uncached and read with the user's JWT.

## Config
| Var | Where | Notes |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | build arg | inlined at build; RLS is the boundary |
| `NEXT_PUBLIC_SITE_URL` | build arg | canonical origin for auth redirects |
| `NOTIFICATIONS_URL`, `INTERNAL_HMAC_SECRET` | runtime | internal calls |
| `EXAMS_URL` (self-hosted) or `EXAMS_DATABASE_URL` + `LLM_HUB_URL` + `LLM_HUB_API_KEY` (embedded grader); none = staff grade by hand | runtime | see [exams](exams.md) |
| `CERTIFICATES_URL` (self-hosted) or, when unset, embedded with optional `CERT_SIGNING_KEY`, `ISSUER_NAME` | runtime | see [certificates](certificates.md) |
| `BILLING_URL` (self-hosted) or, when unset, the billing service env (`BILLING_DATABASE_URL`, `RAZORPAY_*`, `SELLER_*`, `APP_ENV`) for the embedded app | runtime | see [billing](billing.md) |
| `LLM_HUB_URL`, `LLM_HUB_API_KEY`, `LLM_HUB_AGENT_SECRET` | runtime, server only | `/admin/llm-hub` (playground, health, content runner, provider accounts); page shows setup steps when unset. Provider keys typed there pass through the server action to the hub once and are never stored or read back by web |

## Tests
`pnpm --filter @academy/web test` (Vitest: validation, LMS helpers). E2E is manual via the verification checklists in
the root README; Playwright is available in CI images if we add it.
