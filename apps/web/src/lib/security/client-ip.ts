/**
 * Client IP for rate limiting, from proxy headers we trust. Behind the edge Caddy (or Vercel) the proxy overwrites
 * X-Forwarded-For with the address it saw, so the right-most entry is the client. Each extra trusted hop in front
 * (e.g. Cloudflare -> Caddy) appends one more: set TRUSTED_PROXY_HOPS to the number of proxies you run. Left-most
 * entries are client-controlled and never used. IPv6 is bucketed per /64 (one subscriber usually owns a /64).
 */
export function clientIp(headers: Headers, hops = Number(process.env.TRUSTED_PROXY_HOPS ?? 1)): string {
  const chain = (headers.get("x-forwarded-for") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const n = Number.isInteger(hops) && hops > 0 ? hops : 1;
  const raw = chain.length ? chain[Math.max(0, chain.length - n)] : (headers.get("x-real-ip") ?? "").trim();
  return normalizeIp(raw) ?? "unknown";
}

export function normalizeIp(raw: string): string | null {
  if (!raw) return null;
  const ip = raw.replace(/^\[|\](:\d+)?$/g, "").replace(/%.*$/, "");
  if (/^\d{1,3}(\.\d{1,3}){3}(:\d+)?$/.test(ip)) return ip.replace(/:\d+$/, "");
  if (!ip.includes(":")) return null;
  const v4mapped = ip.match(/^::ffff:(\d{1,3}(\.\d{1,3}){3})$/i);
  if (v4mapped) return v4mapped[1];
  const [head, tail = ""] = ip.split("::");
  const h = head ? head.split(":") : [];
  const t = ip.includes("::") && tail ? tail.split(":") : [];
  if (!ip.includes("::") && h.length !== 8) return null;
  const groups = [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t];
  if (groups.length !== 8 || groups.some((g) => !/^[0-9a-f]{1,4}$/i.test(g))) return null;
  return `${groups.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(":")}::/64`;
}
