"use server";
import { revalidatePath } from "next/cache";
import { action, dbErrorMessage } from "@/lib/action";
import { createClient } from "@/lib/supabase/server";
import { brandSchema, briefSchema, campaignSchema, campaignStatusSchema, markPostedSchema } from "@/lib/validation/agents";

// All writes run under the admin's JWT: RLS + marketing_mark_posted() re-check has_role('admin') in SQL.
const done = (message: string) => {
  revalidatePath("/admin/marketing");
  return { status: "ok" as const, message };
};

export const saveBrand = action({ schema: brandSchema, roles: ["admin"] }, async ({ marketingDailyCap, autoBriefs, ...brand }, user) => {
  const supabase = await createClient();
  const at = new Date().toISOString();
  for (const [key, value] of [["brand.profile", brand], ["marketing.daily_cap", marketingDailyCap], ["marketing.auto_briefs", autoBriefs]] as const) {
    const { error } = await supabase.from("agent_settings").update({ value: value as never, updated_by: user!.id, updated_at: at }).eq("key", key);
    if (error) return { status: "error", message: dbErrorMessage(error) };
  }
  return done("Brand saved. Every new draft uses it.");
});

export const createCampaign = action({ schema: campaignSchema, roles: ["admin"] }, async (c, user) => {
  const supabase = await createClient();
  const { error } = await supabase.from("marketing_campaigns").insert({
    name: c.name, goal: c.goal, key_message: c.keyMessage ?? null, channels: c.channels, starts_on: c.startsOn, ends_on: c.endsOn,
    posts_per_week: c.postsPerWeek, created_by: user!.id,
  });
  if (error) return { status: "error", message: dbErrorMessage(error) };
  return done("Campaign created. Briefs start at the next 08:00 IST planning run.");
});

export const setCampaignStatus = action({ schema: campaignStatusSchema, roles: ["admin"] }, async ({ id, status }) => {
  const supabase = await createClient();
  const { error } = await supabase.from("marketing_campaigns").update({ status }).eq("id", id);
  if (error) return { status: "error", message: dbErrorMessage(error) };
  return done(`Campaign ${status}`);
});

export const createBrief = action({ schema: briefSchema, roles: ["admin"] }, async (b, user) => {
  const supabase = await createClient();
  const channels = b.kind === "blog_post" ? ["blog"] : b.kind === "newsletter" ? ["email"] : (b.channels ?? ["linkedin", "x", "instagram"]).filter((c) => ["linkedin", "x", "instagram"].includes(c));
  if (channels.length === 0) return { status: "error", message: "Pick LinkedIn, X or Instagram for a social pack" };
  const { error } = await supabase.from("marketing_briefs").insert({ kind: b.kind, topic: b.topic, input: { facts: b.facts, links: b.links }, channels, created_by: user!.id });
  if (error) return { status: "error", message: dbErrorMessage(error) };
  return done("Brief queued. Drafts land in the review queue within the hour.");
});

export const markPosted = action({ schema: markPostedSchema, roles: ["admin"] }, async ({ id, url }) => {
  const supabase = await createClient();
  const { error } = await supabase.rpc("marketing_mark_posted", { _id: id, _url: url });
  if (error) return { status: "error", message: error.code === "22023" ? (error.message ?? "Not allowed") : dbErrorMessage(error) };
  return done("Marked as posted");
});
