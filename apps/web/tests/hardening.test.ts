import { beforeAll, describe, expect, it, vi } from "vitest";
import { clientIp, normalizeIp } from "@/lib/security/client-ip";
import { buildEvent, parseStack } from "@/lib/observability/report";

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

beforeAll(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL ??= "https://example.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??= "sb_publishable_test_key_123456";
  process.env.NEXT_PUBLIC_SITE_URL ??= "https://academy.example.in";
});

const h = (xff?: string, real?: string) => new Headers({ ...(xff ? { "x-forwarded-for": xff } : {}), ...(real ? { "x-real-ip": real } : {}) });

describe("clientIp", () => {
  it("takes the right-most hop the proxy wrote, never the spoofable left-most", () => {
    expect(clientIp(h("6.6.6.6, 203.0.113.9"), 1)).toBe("203.0.113.9");
    expect(clientIp(h("6.6.6.6, 203.0.113.9, 10.0.0.2"), 2)).toBe("203.0.113.9");
    expect(clientIp(h("203.0.113.9"), 3)).toBe("203.0.113.9");
  });
  it("falls back to x-real-ip, then unknown", () => {
    expect(clientIp(h(undefined, "198.51.100.7"), 1)).toBe("198.51.100.7");
    expect(clientIp(h(), 1)).toBe("unknown");
  });
  it("buckets IPv6 per /64 and unwraps v4-mapped", () => {
    expect(normalizeIp("2001:db8:abcd:12:1::5")).toBe("2001:db8:abcd:12::/64");
    expect(normalizeIp("2001:0db8:abcd:0012:ffff:ffff:ffff:ffff")).toBe("2001:db8:abcd:12::/64");
    expect(normalizeIp("::ffff:192.0.2.1")).toBe("192.0.2.1");
    expect(normalizeIp("[2001:db8::1]:443")).toBe("2001:db8:0:0::/64");
    expect(normalizeIp("192.0.2.1:8080")).toBe("192.0.2.1");
    expect(normalizeIp("not-an-ip")).toBeNull();
  });
});

describe("rate limit keys", () => {
  it("are HMACs: stable, bucket-separated, case-insensitive on identity, 64 hex (what public.rate_limit accepts)", async () => {
    const { limiterKey } = await import("@/lib/security/rate-limit");
    const s = "x".repeat(32);
    const a = limiterKey(s, "otp_request_email", "email:Alice@Example.com");
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).toBe(limiterKey(s, "otp_request_email", "email:alice@example.com"));
    expect(a).not.toBe(limiterKey(s, "otp_verify_email", "email:alice@example.com"));
    expect(a).not.toBe(limiterKey("y".repeat(32), "otp_request_email", "email:alice@example.com"));
  });
});

describe("error reports", () => {
  const stack = `TypeError: boom
    at render (/app/apps/web/.next/server/chunks/page.js:10:5)
    at async Promise.all (index 0)
    at runMicrotasks (node:internal/process/task_queues:96:5)
    at Object.x (/app/node_modules/react-dom/cjs/server.js:20:7)`;
  it("parses V8 stacks oldest-first with in_app flags", () => {
    const f = parseStack(stack);
    expect(f.at(-1)).toMatchObject({ function: "render", lineno: 10, colno: 5, in_app: true });
    expect(f[0]).toMatchObject({ in_app: false });
  });
  it("builds a Sentry event without query strings or PII", () => {
    const e = buildEvent(Object.assign(new TypeError("boom"), { stack }), { source: "server", path: "/courses/x", method: "GET", userId: "u1" });
    expect(e.event_id).toMatch(/^[0-9a-f]{32}$/);
    expect(e.exception.values[0]).toMatchObject({ type: "TypeError", value: "boom" });
    expect(e.user).toEqual({ id: "u1" });
    expect(JSON.stringify(e)).not.toContain("@");
  });
});

describe("course structured data", () => {
  it("has the fields Google requires and escapes </script>", async () => {
    const { courseLd, jsonLd } = await import("@/lib/seo/site");
    const ld = courseLd({
      slug: "llm-foundations", title: "LLM </script> Foundations", subtitle: "s", description: null, price_paise: 149900,
      level: "beginner", instructor_name: "Rishi", tags: ["llm"], total_minutes: 185, published_at: null,
    });
    expect(ld).toMatchObject({ "@type": "Course", provider: { "@type": "Organization" }, isAccessibleForFree: false });
    expect(ld.offers[0]).toMatchObject({ price: "1499.00", priceCurrency: "INR", category: "Paid" });
    expect(ld.hasCourseInstance[0]).toMatchObject({ courseMode: "Online", courseWorkload: "PT3H" });
    expect(ld.url).toBe(new URL("/courses/llm-foundations", process.env.NEXT_PUBLIC_SITE_URL).toString());
    expect(jsonLd(ld).__html).not.toContain("</script>");
  });
});
