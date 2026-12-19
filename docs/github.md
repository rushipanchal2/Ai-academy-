# GitHub automation & phone alerts

## What runs where
| Workflow | Trigger | Does |
|---|---|---|
| `ci.yml` | PR, push to `main`/`feature/**` | lint, typecheck, test, build (Turbo cache), RLS suite, Docker builds (BuildKit GHA cache), dependency review; `ci-ok` = single required check |
| `codeql.yml` | PR/push to `main`, weekly | CodeQL `security-extended` for TS/JS **and** the workflows themselves (`actions`) |
| `scorecard.yml` | push `main`, weekly | OpenSSF Scorecard → Security tab |
| `deploy.yml` | push `main` | test → ntfy "awaiting approval" → production (env approval) |
| `notify.yml` | workflow results, PRs, reviews, issues, releases, manual | ntfy push (see below) |
| `security-alerts.yml` | daily 09:00 IST | ntfy digest of new code-scanning / Dependabot / (optional) secret-scanning alerts |
| `labeler.yml` | PR | path labels (`area:*`, `migration`, `docs`) → release-note categories |
| `dependabot-automerge.yml` | Dependabot PR | auto-merge dev-dep + Actions patch/minor after `ci-ok` passes |
| `release.yml` | tag `v*.*.*` | GitHub Release with generated, categorized notes |

All third-party actions are pinned to full commit SHAs (version in a trailing comment); Dependabot bumps them.
Every workflow declares least-privilege `permissions`. Nothing that runs on `pull_request_target`/`workflow_run`
checks out or executes PR code.

## ntfy alerts
| Event | Priority |
|---|---|
| Deploy failed / production rejected, CI red on `main` | 5 (urgent, bypasses DND if you allow it) |
| Production awaiting approval, CI red on a PR, changes requested, high/critical security alert | 4 |
| PR opened / approved / reviewed, new issue, release, deploy succeeded | 3 |
| Dependabot PR opened, PR merged/closed | 2 (silent) |

Successful CI runs and feature-branch pushes stay quiet (the PR run reports failures).

### Setup (5 minutes)
1. Install **ntfy** (Play Store / F-Droid / App Store).
2. Make an unguessable topic: `echo "academy-$(openssl rand -hex 12)"`. On free ntfy.sh, anyone who knows a topic
   name can read it, so the name is the secret.
3. In the app: **+ → Subscribe to topic**, server `ntfy.sh`, paste the topic.
4. GitHub → Settings → Secrets and variables → **Actions** → New repository secret
   `NTFY_TOPIC_URL` = `https://ntfy.sh/<topic>`. Add the **same secret under Dependabot** (same page, Dependabot tab).
5. Actions → **Notify** → Run workflow. Your phone should buzz.

Optional: `NTFY_TOKEN` (`tk_...`) once you self-host ntfy with auth (`auth-default-access: deny-all`).
For iOS instant delivery from a self-hosted server set `upstream-base-url: "https://ntfy.sh"`.
Optional: `SECURITY_ALERTS_TOKEN`, a fine-grained PAT for this repo with *Secret scanning alerts: read*, to include
secret-scanning alerts in the daily digest (GITHUB_TOKEN can't read them).

The same topic can take app alerts later (Apprise/ntfy from the notifications service), so keep it out of the repo.

## Repo settings (admin UI, one time)
- [ ] **Settings → General**: allow **squash merging only**, enable **Allow auto-merge**, **Automatically delete head branches**.
- [ ] **Settings → Rules → Rulesets → New → Import a ruleset** → `.github/rulesets/main.json`
      (PR required, squash only, linear history, `ci-ok` must pass, CodeQL high+ blocks, no force-push/deletion;
      admins can bypass through a PR in emergencies). Import *after* this PR merges so `ci-ok` and CodeQL have run once.
- [ ] **Settings → Advanced Security**: enable Dependency graph, **Dependabot alerts**, **Dependabot security updates**,
      **Secret Protection** + **Push protection**, **Private vulnerability reporting**. Code scanning: leave on
      "Advanced" (this repo's `codeql.yml`); do not also enable Default setup.
- [ ] **Settings → Environments → production**: Required reviewers = you, *Prevent self-review* off (solo),
      Deployment branches = `main`. (`test`: no reviewers.) See `docs/deploy.md` for env secrets.
- [ ] **Settings → Actions → General**: Workflow permissions = *Read repository contents*; allow Actions to
      create/approve PRs = off.
- [ ] Secrets: `NTFY_TOPIC_URL` (Actions + Dependabot); optional `NTFY_TOKEN`, `SECURITY_ALERTS_TOKEN`.

## Projects board (optional, free)
Create a user-level Project (Board) "AI Academy", fields: *Phase* (single select 1-7, Agent ops), *Status*.
Turn on the built-in workflows "Item added → Todo", "PR merged → Done", "Auto-add from repository" with filter
`is:issue,pr is:open`. Issue forms already ask for the phase.

## Releasing
`git tag v0.2.0 && git push origin v0.2.0` on a `main` commit that production runs. Notes are grouped by label.
