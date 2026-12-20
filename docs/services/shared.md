# shared contracts (`packages/shared`)

Imported as `@academy/shared/<module>`. Build it first (`pnpm --filter @academy/shared build`); Turbo does this via `^build`.

| Module | Exports | Used by |
|---|---|---|
| `roles` | `ROLES`, `AppRole` | everything |
| `rbac` | `hasAnyRole`, role helpers, `ROUTE_ACL` (`/exams`, `/progress`, `/leaderboard`, `/referrals` = any signed-in user; `/verify`, `/r` public) | web DAL, proxy, `action()` |
| `events` | `domainEvent` (`identity.user_signed_up.v1`, `identity.role_changed.v1`), `sendRequest` | producers, notifications |
| `service-auth` | `signRequest`, `verifyRequest`, `SIGNATURE_HEADER` | every internal call |
| `billing` | GST maths, order/coupon contracts | web, billing |
| `exams` | `questionDef` / `questionSet` (5 kinds), `examSettings`, `responseValue`, `gradeVerdict`, `REVIEW_CONFIDENCE`, `examGradedEvent` | web (admin editor, actions), exams worker |
| `certificates` | `certificateView`, `pdfRequest` / `credentialRequest`, `normalizeCertCode`, `certUrls`, `linkedInAddUrl`, `XP_RULES`, `LEADERBOARD_PERIODS` | web, certificates service |
| `referrals` | `normalizeReferralCode`, `REF_COOKIE` + `parseRefCookie`/`formatRefCookie`, `upiVpa` / `ifsc` / `bankAccountNumber` / `pan` / `referralCode` Zod, `tdsPreview`, `commissionPaise`, `WITHDRAWAL_STATUSES` | web |
| `cards` | `CardDeck`, 10 visual types, `cardDeckJsonSchema()`, `QuizSpec`, `ExamQuestionsSpec`, `CourseManifest` (modules, exams, launch coupons) | web renderer, llm-hub, content CLI |

## Versioning rules
- Event types carry a version suffix (`.v1`). A breaking change adds `.v2` alongside; consumers accept both until
  producers migrate.
- Contracts are Zod first; derive TypeScript types (`z.infer`) and JSON Schema from them, never the reverse.
- Changing a contract is an architecture change: update this page and the consumers' pages in the same PR.
