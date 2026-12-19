import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeHighlight from "rehype-highlight";
import { cn } from "@/lib/utils";

/** Renders trusted-author markdown. Raw HTML is NOT enabled (no rehype-raw), so content can't inject markup. */
export function Markdown({ children, className }: { children: string; className?: string }) {
  return (
    <div className={cn("lesson-prose prose prose-neutral max-w-none dark:prose-invert prose-headings:tracking-tight prose-a:font-medium prose-table:text-sm", className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[[rehypeHighlight, { detect: false, ignoreMissing: true }]]}
        components={{
          a: ({ href, children }) => {
            const external = href?.startsWith("http");
            return <a href={href} {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}>{children}</a>;
          },
          pre: ({ children }) => <pre className="overflow-x-auto p-4 text-[13px] leading-relaxed">{children}</pre>,
        }}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
