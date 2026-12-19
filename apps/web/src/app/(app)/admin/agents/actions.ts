"use server";
import { revalidatePath, updateTag } from "next/cache";
import { action, dbErrorMessage } from "@/lib/action";
import { NEWS_TAG } from "@/lib/news";
import { createClient } from "@/lib/supabase/server";
import { decideSchema, planInput, planSchema, planStatusSchema, settingsSchema, sourceToggleSchema } from "@/lib/validation/agents";

// Every write runs under the admin's JWT: RLS policies and review_decide() re-check has_role('admin') in SQL.
const done = (message: string) => {
  revalidatePath("/admin/agents");
  return { status: "ok" as const, message };
};

export const decideReview = action({ schema: decideSchema, roles: ["admin"] }, async ({ id, decision, note }) => {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("review_decide", { _id: id, _approve: decision === "approve", _note: note });
  if (error) return { status: "error", message: error.code === "22023" ? (error.message ?? "Invalid target") : dbErrorMessage(error) };
  updateTag(NEWS_TAG);
  return done(data === "published" ? "Approved and published" : data === "approved" ? "Approved (nothing to publish automatically)" : `Marked ${data}`);
});

export const queuePlan = action({ schema: planSchema, roles: ["admin"] }, async (p, user) => {
  const supabase = await createClient();
  const { error } = await supabase.from("content_plans").insert({
    kind: p.kind, title: p.lesson, input: planInput(p), target_lesson_id: p.targetLessonId ?? null, created_by: user!.id,
  });
  if (error) return { status: "error", message: dbErrorMessage(error) };
  return done("Queued. The content factory picks it up within 10 minutes.");
});

export const setPlanStatus = action({ schema: planStatusSchema, roles: ["admin"] }, async ({ id, status }) => {
  const supabase = await createClient();
  const { error } = await supabase.from("content_plans").update({ status }).eq("id", id);
  if (error) return { status: "error", message: dbErrorMessage(error) };
  return done(status === "cancelled" ? "Cancelled" : "Re-queued");
});

export const saveSettings = action({ schema: settingsSchema, roles: ["admin"] }, async (s, user) => {
  const supabase = await createClient();
  const values: Record<string, unknown> = {
    "pipelines.paused": s.paused, "news.gate": s.newsGate, "news.daily_cap": s.newsDailyCap,
    "news.auto_min_score": s.newsAutoMinScore, "content.daily_cap": s.contentDailyCap, "digest.enabled": s.digestEnabled,
  };
  for (const [key, value] of Object.entries(values)) {
    const { error } = await supabase.from("agent_settings").update({ value: value as never, updated_by: user!.id, updated_at: new Date().toISOString() }).eq("key", key);
    if (error) return { status: "error", message: dbErrorMessage(error) };
  }
  return done("Settings saved. The worker reads them on its next run.");
});

export const toggleSource = action({ schema: sourceToggleSchema, roles: ["admin"] }, async ({ id, enabled }) => {
  const supabase = await createClient();
  const { error } = await supabase.from("agent_sources").update({ enabled }).eq("id", id);
  if (error) return { status: "error", message: dbErrorMessage(error) };
  return done(enabled ? "Source enabled" : "Source disabled");
});
