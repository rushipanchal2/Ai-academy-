# Keeping docs current

Docs change in the **same PR** as the code they describe. Three mechanisms keep that honest:

| Mechanism | Where | Fails when |
|---|---|---|
| Schema check | `node docs/scripts/gen-schema.mjs --check` in CI (`database` job, part of `ci-ok`) | `reference/schema.md` is stale, a table has RLS off, or two migrations share a version |
| Site build | `pnpm turbo run build` in CI builds `@academy/docs` | a link between doc pages is dead, or a page breaks the Markdown/Vue build |
| Drift check | `.github/workflows/docs.yml` → `docs/scripts/docs-drift.mjs` | the PR touches `services/`, `supabase/migrations/`, `packages/shared/src/`, web auth/API code, deploy config, `infra/` or `.env.example` files and no doc page; prints which pages to update |

Escape hatch for the drift check: add the label **`docs-not-needed`** and say why in the PR body (e.g. a pure refactor).
Agents follow the same rules via `AGENTS.md` / `CLAUDE.md` at the repo root.

## What goes where
| Change | Update |
|---|---|
| New/changed table, policy, RPC | [Data model](../architecture/data-model.md) if the model or a pattern changed; always regenerate the schema reference |
| New service | [Service catalog](../services/index.md) row + `services/<name>.md` + container diagram in [overview](../architecture/overview.md) |
| New flow touching auth, money, grading or certificates | sequence diagram in [Key flows](../architecture/flows.md) |
| New env var / secret | [deploy.md](../deploy.md) tables + `docs/secrets/*.env` template + [environments](../operations/environments.md) if it differs per env |
| Expensive-to-reverse choice | new [ADR](../adr/index.md) |
| Phase / PR state change | [Roadmap & status](../status.md) |
| New failure mode you debugged | [Runbook](../operations/runbook.md) entry |
| Server bootstrap, host stack, monitoring (`infra/`) | [Servers & monitoring](../operations/servers.md) |

## Style
- Audience: experienced engineers. Lead with the decision and the trade-off; link code instead of pasting it.
- Name things exactly as in code (`notify.enqueue`, `requireRole`) so they grep.
- Mark anything not on `main` as pending with its PR number; remove the marker when it merges.
- Mermaid for diagrams. Avoid `{{ }}` outside code blocks (Vue interpolation on the site); keep `<placeholders>` in backticks.
- Links to code use relative paths (`../../apps/web/src/proxy.ts`); the site rewrites them to GitHub.

## Why VitePress
| Option | Verdict |
|---|---|
| Plain Markdown on GitHub only | zero tooling, but no search, nav or dead-link check |
| **VitePress** (chosen) | MIT, Node (same toolchain as the repo, one more pnpm workspace), renders our existing Markdown unchanged, local search, dead-link check at build, static output for GitHub Pages or any web server we self-host |
| Starlight (Astro) | strong, but wants content under `src/content/docs` with frontmatter on every page, so files wouldn't read naturally on GitHub |
| MkDocs Material | Python toolchain in a Node repo; Material is in maintenance mode |
| Docusaurus | heavier (React/webpack), more config for the same result |

Mermaid is rendered client-side by a 30-line component (`docs/.vitepress/theme/Mermaid.vue`), lazy-loaded only on
pages with diagrams, instead of a third-party plugin.

## Publishing
`main` → Docs workflow → GitHub Pages (`https://rushipanchal2.github.io/ai-academy-/`) once Pages is enabled
(Settings → Pages → Source: GitHub Actions) and the repo variable `DOCS_PAGES=true` is set. To self-host:
`DOCS_BASE=/ pnpm --filter @academy/docs build` and serve `docs/.vitepress/dist` from Caddy.
