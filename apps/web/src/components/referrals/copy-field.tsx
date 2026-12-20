"use client";
import { useState } from "react";
import { Check, Copy, Share2 } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Read-only value with copy and (where supported) native share, for the referral link. */
export function CopyField({ value, label, shareText }: { value: string; label: string; shareText?: string }) {
  const [copied, setCopied] = useState(false);
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
  return (
    <div className="flex w-full items-center gap-2">
      <input readOnly value={value} aria-label={label} onFocus={(e) => e.currentTarget.select()}
        className="h-10 min-w-0 flex-1 rounded-md border border-input bg-muted/40 px-3 font-mono text-sm" />
      <Button type="button" variant="outline" aria-label={`Copy ${label}`}
        onClick={async () => { await navigator.clipboard.writeText(value); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>
        {copied ? <Check /> : <Copy />}{copied ? "Copied" : "Copy"}
      </Button>
      {canShare && (
        <Button type="button" variant="outline" size="icon" aria-label="Share"
          onClick={() => navigator.share({ title: "AI Academy", text: shareText, url: value }).catch(() => undefined)}>
          <Share2 />
        </Button>
      )}
    </div>
  );
}
