import { describe, expect, it } from "vitest";
import { certUrls, linkedInAddUrl, normalizeCertCode } from "../src/certificates.js";
import { isProtectedPath } from "../src/rbac.js";

describe("certificate helpers", () => {
  it("normalizes typed codes and rejects lookalikes", () => {
    expect(normalizeCertCode(" aia-7k2mq-9xz4p ")).toBe("AIA-7K2MQ-9XZ4P");
    expect(normalizeCertCode("AIA-7K2MQ-9XZ4I")).toBeNull(); // Crockford: no I, L, O, U
    expect(normalizeCertCode("AIA-7K2MQ9XZ4P")).toBeNull();
    expect(normalizeCertCode("../etc")).toBeNull();
  });
  it("builds public URLs and the LinkedIn deep link", () => {
    const u = certUrls("https://academy.in/", "AIA-7K2MQ-9XZ4P");
    expect(u.verify).toBe("https://academy.in/verify/AIA-7K2MQ-9XZ4P");
    const l = new URL(linkedInAddUrl({ course_title: "RAG & Evals", issued_at: "2026-12-20T05:30:00Z", code: "AIA-7K2MQ-9XZ4P" }, "AI Academy", u.verify));
    expect(l.searchParams.get("name")).toBe("RAG & Evals");
    expect(l.searchParams.get("issueMonth")).toBe("12");
    expect(l.searchParams.get("certUrl")).toBe(u.verify);
  });
  it("verification is public; progress and leaderboard need sign-in", () => {
    expect(isProtectedPath("/verify/AIA-7K2MQ-9XZ4P")).toBe(false);
    expect(isProtectedPath("/progress")).toBe(true);
    expect(isProtectedPath("/leaderboard")).toBe(true);
  });
});
