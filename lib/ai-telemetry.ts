import { createHash, createHmac, randomUUID } from "node:crypto";
import { basename } from "node:path";

/**
 * Privacy-safe correlation helpers for the AI extraction route.
 * Nothing here stores advertisement text, session tokens or provider keys.
 */

export const AI_EXTRACTION_PROMPT_VERSION = "2026-10-18.1";

export type AiFailureCategory =
  | "timeout"
  | "client_aborted"
  | "rate_limit"
  | "credits"
  | "auth"
  | "provider_error"
  | "provider_unavailable"
  | "truncated_output"
  | "empty_output"
  | "invalid_json"
  | "schema_invalid"
  | "prose_unusable"
  | "network"
  | "unknown";

export type AiAttemptRecord = {
  stage: "extract" | "prose";
  model: string;
  outcome: "ok" | "failed" | "skipped";
  elapsedMs: number;
  category?: AiFailureCategory;
  reason?: string;
  status?: number;
  providerRequestId?: string | null;
  provider?: string | null;
  finishReason?: string | null;
  promptTokens?: number | null;
  completionTokens?: number | null;
};

const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

export function newRequestId() {
  return randomUUID();
}

/** Accept a client-supplied correlation id only when it is a plain token. */
export function requestIdFromHeader(value: string | null | undefined) {
  const trimmed = value?.trim() ?? "";
  return REQUEST_ID_PATTERN.test(trimmed) ? trimmed : newRequestId();
}

/** Keyed fingerprint so repeated inputs can be matched without storing the ad. */
export function inputFingerprint(text: string) {
  const normalized = text.replace(/\s+/g, " ").trim();
  const key = process.env.AI_TELEMETRY_HMAC_KEY?.trim();
  const digest = key
    ? createHmac("sha256", key).update(normalized).digest("hex")
    : createHash("sha256").update(normalized).digest("hex");
  return digest.slice(0, 16);
}

/** The immutable release directory name on the server, or an explicit override. */
export function releaseId() {
  return process.env.APP_RELEASE?.trim() || basename(process.cwd());
}

/** Keeps provider messages but removes long digit runs that could be phone numbers. */
export function sanitizeReason(error: unknown, limit = 300) {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return message.replace(/\s+/g, " ").replace(/\d{9,}/g, "#").slice(0, limit);
}

function statusOf(error: unknown): number | null {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" ? status : null;
}

export function classifyAiFailure(error: unknown): AiFailureCategory {
  if (error instanceof Error && error.name === "ClientAbortError") return "client_aborted";
  const message = error instanceof Error ? error.message : String(error ?? "");
  const status = statusOf(error);
  if (status === 429) return "rate_limit";
  if (status === 402) return "credits";
  if (status === 401 || status === 403) return "auth";
  if (status === 408 || status === 504) return "timeout";
  if (status !== null && status >= 500) return "provider_unavailable";
  if (status !== null && status >= 400) return "provider_error";
  if ((error instanceof Error && ["AbortError", "TimeoutError"].includes(error.name)) || /timed out|timeout|aborted due to timeout/i.test(message)) return "timeout";
  if (/token budget|exceeded its output/i.test(message)) return "truncated_output";
  if (/no readable data/i.test(message)) return "empty_output";
  if (error instanceof SyntaxError || /JSON/i.test(message)) return "invalid_json";
  if (/تعذر التحقق من البيانات/.test(message)) return "schema_invalid";
  if (/usable property description/i.test(message)) return "prose_unusable";
  if (/fetch failed|ECONNRESET|ENOTFOUND|ECONNREFUSED|EAI_AGAIN|network/i.test(message) || error instanceof TypeError) return "network";
  return "unknown";
}

/** Broker-facing Arabic message per failure class; never reveals provider internals. */
export function userMessageForFailure(category: AiFailureCategory) {
  switch (category) {
    case "timeout":
      return "استغرق تحليل الإعلان وقتاً أطول من المعتاد ولم يكتمل. النص محفوظ؛ أعد المحاولة.";
    case "rate_limit":
      return "خدمة التحليل مشغولة حالياً. النص محفوظ؛ أعد المحاولة بعد قليل.";
    case "credits":
    case "auth":
      return "خدمة التحليل غير متاحة مؤقتاً بسبب إعدادات مزود الذكاء الاصطناعي. النص محفوظ؛ أبلغ الإدارة بالرقم المرجعي.";
    case "client_aborted":
      return "أُلغي الطلب قبل اكتمال التحليل. النص محفوظ؛ أعد المحاولة.";
    default:
      return "لم يكتمل تحليل الإعلان الآن. النص محفوظ؛ أعد المحاولة.";
  }
}

/** Only fast, transient failures are worth an automatic client retry. */
export function isRetryableFailure(category: AiFailureCategory) {
  return category === "network" || category === "provider_unavailable" || category === "rate_limit";
}
