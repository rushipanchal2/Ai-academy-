# certificates (`services/certificates`) and Phase 5 scoring

Phase 5: scoring dashboard, leaderboards and QR-verifiable certificates. Like exams, it splits by trust level:

| Part | Where | Who calls it |
|---|---|---|
| Eligibility, idempotent claim, revocation, public verification, XP, leaderboards, analytics | Postgres (`achievements.*` + `public.certificate_*`, `public.leaderboard`, `public.my_progress`, `public.staff_*` SECURITY DEFINER RPCs) | web, with the user's JWT (verify: `anon`) |
| PDF rendering (react-pdf, vector QR) + Open Badges 3.0 credential + VC-JWT signing | `services/certificates` (Hono, :8085, **no database**) | web only, HMAC-signed |

The service is stateless: web reads the certificate through `public.certificate_verify` and passes the snapshot in.
It exists so the signing key lives in one small process instead of the internet-facing web container.
Decision record: [ADR 0006](../adr/0006-certificates.md).

## Rules (in SQL)
- **XP** is derived on read by `achievements.xp_events`: lesson completed 10, course completed 100, passed exam = best
  % on that exam (graded, non-preview). Changing a rule needs no backfill. Compute-on-read is fine at our size; if a
  board query passes ~50 ms, materialise `xp_events` per user/day and refresh it from a job.
- **Leaderboards** (`week` / `month` / `all`, global or per course): signed-in users only; staff, suspended and
  opted-out users are excluded; names shortened to "First L."; ties share a rank. The caller's own rank is computed
  even when they opted out (shown only to them).
- **Eligibility**: course published + enrollment `completed_at` set (every lesson) + every *published* exam of the
  course passed. Learners **claim** (not auto-issue) so they can fix the printed name first; the name is required.
- **Claim is idempotent**: partial unique index on valid rows + `on conflict do nothing`; the loser of a race reads
  the winner's row. Code = `AIA-XXXXX-XXXXX`, 50 random bits of Crockford
  base32 from a v4 UUID (retry on the 2^-50 collision).
- **Immutable snapshot** (name, course title, level, score, dates, salted email hash): a trigger rejects any change
  except revocation and any delete. Revoke/reinstate: admin only, reason required, audited. A learner's claim returns
  their latest row, so a revoked certificate is never self-re-issued; its PDF/credential return 410 and `/verify`
  shows "revoked". **Reissue** (admin, `staff_certificate_reissue`) is for name corrections: revokes the old row with a
  pointer and snapshots the current profile under a new code. A partial unique index keeps one *valid* row per
  learner per course.
- Issue writes `audit_log` (`certificate.issued`) and queues `certificate_issued` email through `notify.outbox` in the
  same transaction.

## Public surface (web)
| Route | Auth | Notes |
|---|---|---|
| `/verify`, `/verify/[code]` | public | `noindex`; shows only what is printed + status; QR target |
| `GET /api/certificates/[code]/pdf` | public | A4 landscape, vector QR (error correction M); `cache-control: public, max-age=300` so revocation shows within 5 min |
| `GET /api/certificates/[code]/credential[?format=jwt]` | public | OpenBadgeCredential (VCDM 2.0 + OB 3.0.3 context); JWT = VC-JWT RS256 with `jwk` + `kid` header (501 if no key) |
| `GET /api/certificates/issuer` | public | issuer `Profile` with the RS256 public JWK |
| `/progress`, `/leaderboard` | signed in | scoring dashboard (XP, rank, streak, 12-week heatmap, per-course progress + claim), boards + opt-out |
| `/admin/certificates`, `/admin/analytics` | admin | search, revoke/reinstate, reissue; per-course funnel (enrolled, active 7d, progress, completion, pass rate, avg score, certificates) |

Recipient privacy: the credential carries `IdentityObject{hashed, identityHash = sha256(lower(email) || salt)}`, never
the address; an employer who has the email can check it. The verify page shows the name only.

## Service API (`services/certificates`)
| Route | Auth | Behaviour |
|---|---|---|
| `GET /health`, `GET /ready` | none | `ready` reports whether signing is on |
| `POST /v1/pdf` | HMAC | `{ certificate }` → `application/pdf`; 409 if revoked |
| `POST /v1/credential` | HMAC | `{ certificate, format: json \| jwt }`; 409 revoked, 503 jwt without a key |
| `POST /v1/issuer` | HMAC | issuer profile + public JWK |

Contracts: `@academy/shared/certificates` (`certificateView`, request schemas, `certUrls`, `linkedInAddUrl`, `XP_RULES`).

## Topologies
| Host | Config on web |
|---|---|
| Compose (own servers) | `CERTIFICATES_URL=http://certificates:8085`; key only in the service env |
| Vercel test | unset: `@academy/certificates/embedded` runs in-process with `SITE_URL = NEXT_PUBLIC_SITE_URL` (unsigned unless `CERT_SIGNING_KEY` is set on web) |

## Config
| Var | Notes |
|---|---|
| `INTERNAL_HMAC_SECRET` | same as web (embedded mode makes a per-process one if unset) |
| `SITE_URL` | public origin printed in the QR and used for credential ids; must equal web's `NEXT_PUBLIC_SITE_URL` |
| `ISSUER_NAME`, `ISSUER_EMAIL` | issuer profile |
| `CERT_SIGNING_KEY` | base64 PKCS#8 RSA ≥ 2048 (`openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 \| base64 -w0`). Required when `APP_ENV=production`. Rotation: old JWTs stop verifying against the new issuer key; the verify page and JSON credential are unaffected |

## Tests
`supabase/tests/80_achievements_test.sql` (privileges, eligibility incl. failed/preview attempts, idempotent claim,
name required, hash, immutability, revocation, leaderboard maths/opt-out/staff exclusion, dashboard, analytics);
`services/certificates/tests` (HMAC, PDF bytes, revoked refusal, deterministic credential, RS256 signature verified with
the published JWK, config guards); notifications template tests.

## Known limits
- Built-in PDF fonts are Latin-only: names in Devanagari or other scripts need an embedded Noto font (+~300 KB).
- No `credentialStatus` list in the credential: status is "check `/verify`". Add a Bitstring Status List if wallets need offline status.
- Leaderboards are computed per request; no caching yet (Phase 7 rate limiting covers abuse).
