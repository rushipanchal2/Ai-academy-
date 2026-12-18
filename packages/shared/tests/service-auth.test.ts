import { describe, expect, it } from "vitest";
import { signRequest, verifyRequest } from "../src/service-auth.js";

const secret = "s".repeat(40);
describe("service-auth HMAC", () => {
  const body = JSON.stringify({ a: 1 });
  it("round-trips", () => {
    expect(verifyRequest(secret, signRequest(secret, "POST", "/v1/send", body), "POST", "/v1/send", body)).toBe(true);
  });
  it("rejects tampering, wrong path, wrong secret, stale, short secret, garbage", () => {
    const h = signRequest(secret, "POST", "/v1/send", body);
    expect(verifyRequest(secret, h, "POST", "/v1/send", body + " ")).toBe(false);
    expect(verifyRequest(secret, h, "POST", "/v1/other", body)).toBe(false);
    expect(verifyRequest("x".repeat(40), h, "POST", "/v1/send", body)).toBe(false);
    expect(verifyRequest(secret, signRequest(secret, "POST", "/v1/send", body, Date.now() - 600_000), "POST", "/v1/send", body)).toBe(false);
    expect(verifyRequest("short", signRequest("short", "POST", "/", ""), "POST", "/", "")).toBe(false);
    expect(verifyRequest(secret, "t=1,v1=zz", "POST", "/", "")).toBe(false);
    expect(verifyRequest(secret, null, "POST", "/", "")).toBe(false);
  });
});
