"use client";
import { useActionState, useState } from "react";
import { Check, Copy } from "lucide-react";
import { SubmitButton } from "@/components/submit-button";
import { Button } from "@/components/ui/button";
import { FieldError, Input, Label, NativeSelect, Textarea } from "@/components/ui/input";
import { idleState, type ActionState } from "@/lib/action-state";
import { createBrief, createCampaign, markPosted, saveBrand } from "./actions";

function Status({ state }: { state: ActionState }) {
  if (state.status === "error") return <p role="alert" className="text-sm text-destructive">{state.message}</p>;
  if (state.status === "ok" && state.message) return <p role="status" className="text-sm text-emerald-600 dark:text-emerald-400">{state.message}</p>;
  return null;
}
const errs = (s: ActionState) => (s.status === "error" ? s.fieldErrors : undefined);

const CHANNELS = [["linkedin", "LinkedIn"], ["x", "X"], ["instagram", "Instagram"], ["blog", "Blog"], ["email", "Email"]] as const;

function ChannelPicker({ options, initial }: { options: readonly (readonly [string, string])[]; initial: string[] }) {
  const [sel, setSel] = useState<string[]>(initial);
  return (
    <fieldset className="flex flex-wrap gap-3 text-sm">
      <legend className="mb-1 text-sm font-medium">Channels</legend>
      <input type="hidden" name="channels" value={sel.join(",")} />
      {options.map(([v, label]) => (
        <label key={v} className="flex items-center gap-1.5">
          <input type="checkbox" checked={sel.includes(v)} onChange={(e) => setSel((s) => (e.target.checked ? [...s, v] : s.filter((x) => x !== v)))} />{label}
        </label>
      ))}
    </fieldset>
  );
}

export type BrandValues = { name: string; tagline: string; audience: string; voice: string[]; avoid: string[]; hashtags: string[]; cta_url: string; emoji: string; marketingDailyCap: number; autoBriefs: boolean };

export function BrandForm({ v }: { v: BrandValues }) {
  const [state, formAction] = useActionState(saveBrand, idleState);
  const fe = errs(state);
  return (
    <form action={formAction} className="grid gap-3 sm:grid-cols-2">
      <div className="flex flex-col gap-1.5"><Label htmlFor="name">Brand name</Label><Input id="name" name="name" defaultValue={v.name} required maxLength={80} /></div>
      <div className="flex flex-col gap-1.5"><Label htmlFor="tagline">Tagline</Label><Input id="tagline" name="tagline" defaultValue={v.tagline} maxLength={160} /></div>
      <div className="flex flex-col gap-1.5 sm:col-span-2"><Label htmlFor="audience">Audience</Label><Input id="audience" name="audience" defaultValue={v.audience} required maxLength={400} /></div>
      <div className="flex flex-col gap-1.5"><Label htmlFor="voice">Voice (one trait per line)</Label><Textarea id="voice" name="voice" rows={4} defaultValue={v.voice.join("\n")} /></div>
      <div className="flex flex-col gap-1.5"><Label htmlFor="avoid">Never say (one per line, checked on every draft)</Label><Textarea id="avoid" name="avoid" rows={4} defaultValue={v.avoid.join("\n")} /></div>
      <div className="flex flex-col gap-1.5"><Label htmlFor="hashtags">Brand hashtags</Label><Input id="hashtags" name="hashtags" defaultValue={v.hashtags.join(", ")} /><FieldError errors={fe?.hashtags} /></div>
      <div className="flex flex-col gap-1.5"><Label htmlFor="cta_url">Call-to-action URL</Label><Input id="cta_url" name="cta_url" type="url" defaultValue={v.cta_url} /><FieldError errors={fe?.cta_url} /></div>
      <div className="flex flex-col gap-1.5"><Label htmlFor="emoji">Emoji</Label>
        <NativeSelect id="emoji" name="emoji" defaultValue={v.emoji}><option value="none">None</option><option value="sparing">Sparing (max one)</option></NativeSelect>
      </div>
      <div className="flex flex-col gap-1.5"><Label htmlFor="marketingDailyCap">Marketing drafts / day</Label><Input id="marketingDailyCap" name="marketingDailyCap" type="number" min={0} max={100} defaultValue={v.marketingDailyCap} /></div>
      <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" name="autoBriefs" defaultChecked={v.autoBriefs} />Auto-brief: social posts for each new AI short, a blog post every Monday</label>
      <div className="flex items-center gap-3 sm:col-span-2"><SubmitButton size="sm" pendingText="Saving…">Save brand</SubmitButton><Status state={state} /></div>
    </form>
  );
}

export function CampaignForm({ today }: { today: string }) {
  const [state, formAction] = useActionState(createCampaign, idleState);
  const fe = errs(state);
  return (
    <form action={formAction} className="grid gap-3 sm:grid-cols-2">
      <div className="flex flex-col gap-1.5"><Label htmlFor="c-name">Campaign</Label><Input id="c-name" name="name" required maxLength={120} placeholder="Free course launch" /><FieldError errors={fe?.name} /></div>
      <div className="flex flex-col gap-1.5"><Label htmlFor="c-ppw">Posts per week</Label><Input id="c-ppw" name="postsPerWeek" type="number" min={1} max={14} defaultValue={3} /></div>
      <div className="flex flex-col gap-1.5 sm:col-span-2"><Label htmlFor="c-goal">Goal and facts the posts may use</Label><Textarea id="c-goal" name="goal" rows={3} required placeholder="Get 500 sign-ups for the free LLM Foundations course. 12 card lessons, no video, free forever." /><FieldError errors={fe?.goal} /></div>
      <div className="flex flex-col gap-1.5 sm:col-span-2"><Label htmlFor="c-msg">Key message (optional)</Label><Input id="c-msg" name="keyMessage" maxLength={1000} /></div>
      <div className="flex flex-col gap-1.5"><Label htmlFor="c-start">Starts</Label><Input id="c-start" name="startsOn" type="date" defaultValue={today} required /></div>
      <div className="flex flex-col gap-1.5"><Label htmlFor="c-end">Ends</Label><Input id="c-end" name="endsOn" type="date" required /><FieldError errors={fe?.endsOn} /></div>
      <div className="sm:col-span-2"><ChannelPicker options={CHANNELS} initial={["linkedin", "x"]} /><FieldError errors={fe?.channels} /></div>
      <div className="flex items-center gap-3 sm:col-span-2"><SubmitButton size="sm" pendingText="Creating…">Create campaign</SubmitButton><Status state={state} /></div>
    </form>
  );
}

export function BriefForm() {
  const [state, formAction] = useActionState(createBrief, idleState);
  const [kind, setKind] = useState("social_pack");
  const fe = errs(state);
  return (
    <form action={formAction} className="grid gap-3 sm:grid-cols-2">
      <div className="flex flex-col gap-1.5"><Label htmlFor="b-kind">Draft</Label>
        <NativeSelect id="b-kind" name="kind" value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="social_pack">Social pack (LinkedIn / X / Instagram carousel)</option>
          <option value="blog_post">SEO blog post</option>
          <option value="newsletter">Email newsletter</option>
        </NativeSelect>
      </div>
      <div className="flex flex-col gap-1.5"><Label htmlFor="b-topic">Topic</Label><Input id="b-topic" name="topic" required maxLength={300} placeholder="Why your RAG app needs evals" /><FieldError errors={fe?.topic} /></div>
      <div className="flex flex-col gap-1.5 sm:col-span-2"><Label htmlFor="b-facts">Facts the draft may use (numbers not here get flagged)</Label><Textarea id="b-facts" name="facts" rows={4} required /><FieldError errors={fe?.facts} /></div>
      <div className="flex flex-col gap-1.5 sm:col-span-2"><Label htmlFor="b-links">Links it may use (one per line)</Label><Textarea id="b-links" name="links" rows={2} /><FieldError errors={fe?.links} /></div>
      {kind === "social_pack" && <div className="sm:col-span-2"><ChannelPicker options={CHANNELS.slice(0, 3)} initial={["linkedin", "x", "instagram"]} /></div>}
      <div className="flex items-center gap-3 sm:col-span-2"><SubmitButton size="sm" pendingText="Queuing…">Queue brief</SubmitButton><Status state={state} /></div>
    </form>
  );
}

export function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button type="button" size="sm" variant="outline" onClick={() => navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); })}>
      {copied ? <Check aria-hidden /> : <Copy aria-hidden />}{copied ? "Copied" : "Copy"}
    </Button>
  );
}

export function MarkPostedForm({ id }: { id: string }) {
  const [state, formAction] = useActionState(markPosted, idleState);
  return (
    <form action={formAction} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="id" value={id} />
      <Input name="url" type="url" placeholder="https://… link of the live post (optional)" className="h-8 w-72 text-xs" aria-label="Live post URL" />
      <SubmitButton size="sm" pendingText="Saving…">Mark posted</SubmitButton>
      <Status state={state} />
    </form>
  );
}
