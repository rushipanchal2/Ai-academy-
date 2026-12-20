import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { PostgrestClient } from "@supabase/postgrest-js";
import { publicEnv } from "@/lib/env";
import type { Database } from "@/lib/database.types";

/** Public AI Shorts (published by review_decide / news auto-gate). Session-less + shared cache, like the catalog. */
export const NEWS_TAG = "news";

function anon() {
  const key = publicEnv.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  return new PostgrestClient<Database>(`${publicEnv.NEXT_PUBLIC_SUPABASE_URL}/rest/v1`, {
    headers: { apikey: key, ...(key.startsWith("eyJ") ? { Authorization: `Bearer ${key}` } : {}) },
  });
}

export type AiShort = Database["public"]["Tables"]["ai_shorts"]["Row"];
export type ShortReport = { executive_summary?: string; how_it_works?: string; benchmarks_and_limits?: string; try_it?: string };

export async function getShorts(limit = 30): Promise<AiShort[]> {
  "use cache";
  cacheLife("minutes");
  cacheTag(NEWS_TAG);
  const { data, error } = await anon().from("ai_shorts").select("*").order("published_at", { ascending: false }).limit(limit);
  if (error) throw new Error(`ai_shorts: ${error.message}`);
  return data ?? [];
}

export async function getShort(slug: string): Promise<AiShort | null> {
  "use cache";
  cacheLife("minutes");
  cacheTag(NEWS_TAG);
  const { data } = await anon().from("ai_shorts").select("*").eq("slug", slug).maybeSingle();
  return data ?? null;
}
