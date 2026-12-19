# Agents worker (`services/agents`)

24/7 pipelines that draft academy content through the LLM hub and queue every draft for human review:
course card decks and quizzes from admin-queued plans, Inshorts-style AI news from RSS/arXiv/Hugging Face papers,
a daily digest draft, and marketing drafts (LinkedIn/X/Instagram carousel, SEO blog, newsletter) in the brand voice with a posting calendar. Agents only draft; publishing is an admin decision enforced in Postgres.

Docs: [service page](../../docs/services/agents.md) · [ADR 0003](../../docs/adr/0003-agents-worker.md) ·
[Oracle VM deploy](../../docs/operations/agents-vm.md).

```bash
cp services/agents/.env.example services/agents/.env   # DATABASE_URL (agents_app), LLM_HUB_URL, LLM_HUB_API_KEY
pnpm --filter @academy/agents dev                      # or: docker compose up agents
pnpm --filter @academy/agents run-once news-fetch      # one pipeline now: news-fetch|news-draft|news-digest|content-factory|marketing-plan|marketing-draft|ops
pnpm --filter @academy/agents test
```
