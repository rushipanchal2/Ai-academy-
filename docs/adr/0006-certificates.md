# ADR 0006: Certificates and scores live in Postgres; a stateless service renders and signs

- Status: accepted (Phase 5 PR, 2026-12-20)
- Context: Phase 5 needs QR-verifiable certificates, Open Badges 3.0, leaderboards and a scoring dashboard on top of
  LMS progress (`public`) and exam results (`exams.*`), idempotent issuance, and a key that signs credentials.

## Decision
1. **Rules in SQL** (`achievements` schema): eligibility, idempotent claim (`unique (user_id, course_id)`), immutable
   snapshot rows, revocation, XP, leaderboards and analytics are SECURITY DEFINER RPCs, same pattern as ADR 0005.
2. **XP is derived, not stored**: one function (`achievements.xp_events`) defines it from lesson/course completions and
   best passed exam scores.
3. **Learner claims** the certificate (no auto-issue on completion), so the printed name is confirmed first.
4. **`services/certificates`** is a stateless Hono service with no DB role: web passes the verified snapshot; the
   service renders the PDF and builds/signs the Open Badges 3.0 credential as a **VC-JWT (RS256)**. Embedded in web on
   the free Vercel host, like billing.
5. **The database is the source of truth for validity** (`/verify/<code>`); signed credentials are portable copies.

## Alternatives considered (and why not)
- *Issue inside web*: simplest, but the signing key would sit in the internet-facing container.
- *Data Integrity proofs (eddsa-rdfc-2022)*: needs JSON-LD canonicalisation (RDFC) and its dependency tree in the
  service; VC-JWT is one of the two OB 3.0 proof formats and uses `node:crypto` only.
- *Stored XP ledger with triggers*: faster reads, but every rule change needs a backfill and triggers would couple
  `exams.*` and `public` writes to this schema. Revisit with a materialised view when a board query passes ~50 ms.
- *Auto-issue on completion*: no chance to fix a wrong/missing name before an immutable snapshot is taken.
- *Hosted credential platforms (Accredible, Certifier)*: per-certificate cost and lock-in; against the portability rule.

## Consequences
- \+ One transaction issues, audits and queues the email; replays and races return the same certificate.
- \+ Revocation is instant on the verify page (PDF/credential caches are 5 min).
- − JWTs stay verifiable only while the issuer key is unchanged; rotation needs a JWKS history (not built).
- − Compute-on-read boards cost O(events) per request; fine for thousands of learners, not for 100k+.
