import { afterEach, describe, expect, it } from "vitest";
import { OpenRouterRequestError } from "@/lib/openrouter";
import { classifyAiFailure, inputFingerprint, isRetryableFailure, requestIdFromHeader, sanitizeReason, userMessageForFailure } from "@/lib/ai-telemetry";

describe("AI failure classification", () => {
  it("separates provider, quota, credit, auth, timeout and output problems", () => {
    expect(classifyAiFailure(new OpenRouterRequestError("OpenRouter 429: rate limited", 429))).toBe("rate_limit");
    expect(classifyAiFailure(new OpenRouterRequestError("OpenRouter 402: insufficient credits", 402))).toBe("credits");
    expect(classifyAiFailure(new OpenRouterRequestError("OpenRouter 401: bad key", 401))).toBe("auth");
    expect(classifyAiFailure(new OpenRouterRequestError("OpenRouter 400: Provider returned error", 400))).toBe("provider_error");
    expect(classifyAiFailure(new OpenRouterRequestError("OpenRouter 502: upstream", 502))).toBe("provider_unavailable");
    expect(classifyAiFailure(new Error("The operation was aborted due to timeout"))).toBe("timeout");
    expect(classifyAiFailure(new Error("AI extraction timed out after 25000ms."))).toBe("timeout");
    expect(classifyAiFailure(new Error("OpenRouter response exceeded its output token budget."))).toBe("truncated_output");
    expect(classifyAiFailure(new Error("OpenRouter returned no readable data."))).toBe("empty_output");
    expect(classifyAiFailure(new SyntaxError("Unexpected token"))).toBe("invalid_json");
    expect(classifyAiFailure(new Error("تعذر التحقق من البيانات المستخرجة."))).toBe("schema_invalid");
    expect(classifyAiFailure(new Error("AI did not return a usable property description."))).toBe("prose_unusable");
    expect(classifyAiFailure(new TypeError("fetch failed"))).toBe("network");
  });

  it("only offers an automatic retry for fast transient classes", () => {
    expect(isRetryableFailure("network")).toBe(true);
    expect(isRetryableFailure("provider_unavailable")).toBe(true);
    expect(isRetryableFailure("timeout")).toBe(false);
    expect(isRetryableFailure("credits")).toBe(false);
    expect(userMessageForFailure("credits")).toContain("النص محفوظ");
    expect(userMessageForFailure("timeout")).toContain("النص محفوظ");
  });
});

describe("request correlation", () => {
  afterEach(() => { delete process.env.AI_TELEMETRY_HMAC_KEY; });

  it("accepts a plain client token and replaces anything else", () => {
    expect(requestIdFromHeader("3f6c1d2e-aaaa-4bbb-8ccc-123456789abc")).toBe("3f6c1d2e-aaaa-4bbb-8ccc-123456789abc");
    expect(requestIdFromHeader("<script>")).toMatch(/^[0-9a-f-]{36}$/);
    expect(requestIdFromHeader(null)).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("fingerprints the same ad consistently without storing it", () => {
    const first = inputFingerprint("أرض للبيع   حي الياسمين\n500 م");
    expect(first).toHaveLength(16);
    expect(inputFingerprint("أرض للبيع حي الياسمين 500 م")).toBe(first);
    expect(inputFingerprint("أرض للبيع حي النرجس 500 م")).not.toBe(first);
    process.env.AI_TELEMETRY_HMAC_KEY = "secret";
    expect(inputFingerprint("أرض للبيع حي الياسمين 500 م")).not.toBe(first);
  });

  it("keeps provider reasons but masks long digit runs", () => {
    expect(sanitizeReason(new Error("Provider error for 0501234567  on   model"))).toBe("Provider error for # on model");
  });
});
