import { defineConfig } from "vitepress";
import { existsSync, statSync } from "node:fs";
import { posix, resolve } from "node:path";

// One source of truth: these Markdown files render as-is on GitHub (Mermaid included) and as this
// static site (GitHub Pages now, any static host later: `pnpm --filter @academy/docs build` → .vitepress/dist).
const REPO = "https://github.com/rushipanchal2/ai-academy-";

export default defineConfig({
  title: "AI Academy · Engineering",
  description: "Architecture, services, data model, security and operations for the AI Academy platform.",
  // Project Pages live under /<repo>/; override with DOCS_BASE=/ for a custom domain or self-hosting.
  base: process.env.DOCS_BASE ?? "/ai-academy-/",
  cleanUrls: true,
  lastUpdated: true,
  srcExclude: ["**/node_modules/**", "scripts/**"],
  vite: { build: { chunkSizeWarningLimit: 4096 } }, // mermaid is a lazy chunk on diagram pages only
  markdown: {
    config(md) {
      // ```mermaid fences → <Mermaid> (client-rendered; GitHub renders the same fence natively).
      const fence = md.renderer.rules.fence!;
      md.renderer.rules.fence = (tokens, idx, opts, env, self) => {
        const t = tokens[idx];
        if (t.info.trim() === "mermaid") return `<Mermaid code="${encodeURIComponent(t.content)}" />`;
        return fence(tokens, idx, opts, env, self);
      };
      // Relative links that leave docs/ (../apps/web/..., ../supabase/...) point at the code on GitHub,
      // so they work on GitHub *and* on the site, while links inside docs/ stay dead-link-checked.
      md.core.ruler.push("repo_links", (state) => {
        const rel: string | undefined = state.env?.relativePath;
        if (!rel) return;
        for (const block of state.tokens) {
          for (const tok of block.children ?? []) {
            if (tok.type !== "link_open") continue;
            const href = tok.attrGet("href");
            if (!href || /^[a-z]+:|^#|^\//i.test(href)) continue;
            const [path] = href.split("#");
            const target = posix.normalize(posix.join("docs", posix.dirname(rel), path));
            const abs = resolve(__dirname, "..", "..", target);
            // Outside docs/, or inside docs/ but not a page (e.g. docs/secrets/*.env): link the code on GitHub.
            const isPage = /\.md$/.test(target) || (existsSync(abs) && statSync(abs).isDirectory() && existsSync(`${abs}/index.md`));
            if (!target.startsWith("docs/") || !isPage) {
              const kind = existsSync(abs) && statSync(abs).isDirectory() ? "tree" : "blob";
              tok.attrSet("href", `${REPO}/${kind}/main/${target}`);
            }
          }
        }
      });
    },
  },
  themeConfig: {
    search: { provider: "local" },
    editLink: { pattern: `${REPO}/edit/main/docs/:path`, text: "Edit this page" },
    socialLinks: [{ icon: "github", link: REPO }],
    outline: [2, 3],
    nav: [
      { text: "Architecture", link: "/architecture/overview" },
      { text: "Services", link: "/services/" },
      { text: "Operations", link: "/operations/environments" },
      { text: "Status", link: "/status" },
    ],
    sidebar: [
      { text: "Start here", items: [
        { text: "Overview", link: "/" },
        { text: "Local development", link: "/operations/local-dev" },
        { text: "Glossary", link: "/glossary" },
      ] },
      { text: "Architecture", items: [
        { text: "System overview", link: "/architecture/overview" },
        { text: "Key flows", link: "/architecture/flows" },
        { text: "Data model & RLS", link: "/architecture/data-model" },
        { text: "Security model", link: "/architecture/security" },
        { text: "Decisions (ADRs)", link: "/adr/" },
      ] },
      { text: "Services", items: [
        { text: "Catalog", link: "/services/" },
        { text: "web (UI + BFF)", link: "/services/web" },
        { text: "notifications", link: "/services/notifications" },
        { text: "billing", link: "/services/billing" },
        { text: "exams", link: "/services/exams" },
        { text: "certificates", link: "/services/certificates" },
        { text: "llm-hub", link: "/services/llm-hub" },
        { text: "agents (24/7 drafting)", link: "/services/agents" },
        { text: "shared contracts", link: "/services/shared" },
      ] },
      { text: "Operations", items: [
        { text: "Environments", link: "/operations/environments" },
        { text: "Deploy pipeline", link: "/deploy" },
        { text: "Servers & monitoring", link: "/operations/servers" },
        { text: "Runbook", link: "/operations/runbook" },
        { text: "Launch checklist", link: "/operations/launch" },
        { text: "Backups & restore", link: "/operations/backups" },
        { text: "Agents worker on the server", link: "/operations/agents-vm" },
        { text: "GitHub automation & alerts", link: "/github" },
      ] },
      { text: "Reference", items: [
        { text: "Schema (generated)", link: "/reference/schema" },
        { text: "Roadmap & status", link: "/status" },
        { text: "Keeping docs current", link: "/contributing/docs" },
      ] },
    ],
  },
});
