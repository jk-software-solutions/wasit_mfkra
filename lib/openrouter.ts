export const DEFAULT_OPENROUTER_MODEL = "openai/gpt-5.6-sol";
export const DEFAULT_OPENROUTER_FALLBACK_MODELS = ["anthropic/claude-sonnet-5.5"];

type JsonSchema = Record<string, unknown>;

/** Provider-side facts about one completion, for private telemetry only. */
export type OpenRouterCompletionMeta = {
  providerRequestId: string | null;
  provider: string | null;
  finishReason: string | null;
  promptTokens: number | null;
  completionTokens: number | null;
};

export class OpenRouterRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly retryAfterMs: number | null = null,
    readonly providerRequestId: string | null = null,
  ) {
    super(message);
  }
}

function messageFromResponse(body: string) {
  try {
    const parsed = JSON.parse(body) as { error?: { message?: string; metadata?: { provider_name?: string; raw?: string } } };
    const error = parsed.error;
    return [error?.message, error?.metadata?.provider_name, error?.metadata?.raw?.slice(0, 600)].filter(Boolean).join(' | ') || body.slice(0, 1_000);
  } catch {
    return body.slice(0, 1_000);
  }
}

type CompletionBody = {
  id?: string;
  provider?: string;
  error?: { code?: number };
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  choices?: Array<{ finish_reason?: string; native_finish_reason?: string; message?: { content?: string | Array<{ text?: string }> } }>;
};

function completionMeta(parsed: CompletionBody): OpenRouterCompletionMeta {
  const choice = parsed.choices?.[0];
  return {
    providerRequestId: typeof parsed.id === "string" ? parsed.id : null,
    provider: typeof parsed.provider === "string" ? parsed.provider : null,
    finishReason: choice?.finish_reason ?? choice?.native_finish_reason ?? null,
    promptTokens: typeof parsed.usage?.prompt_tokens === "number" ? parsed.usage.prompt_tokens : null,
    completionTokens: typeof parsed.usage?.completion_tokens === "number" ? parsed.usage.completion_tokens : null,
  };
}

function completionText(body: string, onMeta?: (meta: OpenRouterCompletionMeta) => void) {
  const parsed = JSON.parse(body) as CompletionBody;
  onMeta?.(completionMeta(parsed));
  if (parsed.error) throw new OpenRouterRequestError(messageFromResponse(body), parsed.error.code || 502, null, typeof parsed.id === "string" ? parsed.id : null);
  if (parsed.choices?.[0]?.finish_reason === 'length') throw new Error('OpenRouter response exceeded its output token budget.');
  const content = parsed.choices?.[0]?.message?.content;
  const text = typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content.map((part) => part.text || "").join("")
      : "";
  if (!text.trim()) throw new Error("OpenRouter returned no readable data.");
  return text.trim();
}

export function openRouterModelCandidates() {
  const configured = process.env.OPENROUTER_MODEL?.trim() || DEFAULT_OPENROUTER_MODEL;
  const environmentFallbacks = (process.env.OPENROUTER_FALLBACK_MODELS || "")
    .split(",")
    .map((model) => model.trim())
    .filter(Boolean);
  return [...new Set([configured, ...environmentFallbacks, ...DEFAULT_OPENROUTER_FALLBACK_MODELS])];
}

export function isTemporaryOpenRouterError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return error instanceof OpenRouterRequestError
    ? error.status === 408 || error.status === 409 || error.status === 429 || error.status >= 500
    : /\b(?:408|409|429|500|502|503|504)\b|timeout|timed out|temporarily|overloaded|unavailable/i.test(message)
      || (error instanceof Error && ['AbortError', 'TimeoutError'].includes(error.name));
}

function schemaForProvider(model: string, schema: JsonSchema) {
  const unknownValues: Record<string, string | number> = {};
  if (!model.startsWith('anthropic/') || !schema.properties) return { schema, unknownValues };
  // Anthropic limits both union and optional fields. Use required scalar fields
  // with explicit missing-value markers, then restore null without interpreting text.
  const properties = Object.fromEntries(Object.entries(schema.properties as Record<string, JsonSchema>).map(([key, property]) => {
    const variants = property.anyOf as JsonSchema[] | undefined;
    let scalar: JsonSchema;
    if (variants?.length === 2 && variants.some((variant) => variant.type === 'null')) {
      const rest = { ...property };
      delete rest.anyOf;
      scalar = { ...rest, ...variants.find((variant) => variant.type !== 'null') };
    } else if (Array.isArray(property.type) && property.type.includes('null')) {
      scalar = { ...property, type: property.type.find((type) => type !== 'null') };
    } else {
      return [key, property];
    }
    const marker = Array.isArray(scalar.enum) ? '__not_stated__' : scalar.type === 'string' ? '' : -1;
    unknownValues[key] = marker;
    return [key, { ...scalar,
      ...(Array.isArray(scalar.enum) ? { enum: [...scalar.enum.filter((value) => value !== null), marker] } : {}),
      description: `${scalar.description || ''} Missing value marker: ${JSON.stringify(marker)}.` }];
  }));
  return { schema: { ...schema, properties, required: Object.keys(properties) }, unknownValues };
}

export async function requestOpenRouterJson({
  apiKey,
  model,
  system,
  input,
  schemaName,
  schema,
  maxTokens,
  reasoningEffort = "low",
  signal,
  onMeta,
}: {
  apiKey: string;
  model: string;
  system: string;
  input: string;
  schemaName: string;
  schema: JsonSchema;
  maxTokens: number;
  reasoningEffort?: "none" | "low" | "medium" | "high";
  signal?: AbortSignal;
  /** Receives provider request id, finish reason and token usage when a body is readable. */
  onMeta?: (meta: OpenRouterCompletionMeta) => void;
}) {
  const adapted = schemaForProvider(model, schema);
  const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    signal,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
      "HTTP-Referer": process.env.OPENROUTER_SITE_URL?.trim() || "https://notere.net",
      "X-Title": "Mofakira Alwaseet",
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: Object.keys(adapted.unknownValues).length ? `${system}\nالمخطط يستخدم علامات تقنية للحقول غير المذكورة بدلاً من null: -1 للأرقام، ونصاً فارغاً للنصوص، و__not_stated__ للتعدادات. استخدم العلامة المحددة في وصف كل حقل فقط عند غياب المعلومة، ولا تستخدم 0 بدلاً منها. لا تحذف تفاصيل مذكورة في الإعلان.` : system },
        { role: "user", content: input },
      ],
      max_tokens: maxTokens,
      reasoning: { effort: reasoningEffort },
      response_format: {
        type: "json_schema",
        json_schema: { name: schemaName, strict: true, schema: adapted.schema },
      },
    }),
  });
  const body = await response.text();
  if (!response.ok) {
    const message = messageFromResponse(body);
    const retryAfterHeader = response.headers.get("retry-after");
    const retryAfterMs = retryAfterHeader && Number.isFinite(Number(retryAfterHeader))
      ? Math.ceil(Number(retryAfterHeader) * 1_000)
      : null;
    let providerRequestId: string | null = null;
    try {
      const parsed = JSON.parse(body) as { id?: unknown };
      if (typeof parsed.id === "string") providerRequestId = parsed.id;
    } catch {
      // Error bodies are not always JSON.
    }
    throw new OpenRouterRequestError(`OpenRouter ${response.status}: ${message}`, response.status, retryAfterMs, providerRequestId);
  }
  const text = completionText(body, onMeta);
  if (!Object.keys(adapted.unknownValues).length) return text;
  const values = JSON.parse(text) as Record<string, unknown>;
  for (const [key, marker] of Object.entries(adapted.unknownValues)) {
    if (values[key] === marker) values[key] = null;
  }
  return JSON.stringify(values);
}
