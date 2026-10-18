import { afterEach, describe, expect, it, vi } from "vitest";
import { OpenRouterRequestError, requestOpenRouterJson } from "./openrouter";
import { propertyJsonSchema } from './property-schema';

describe("OpenRouter structured extraction", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("sends the schema and returns the assistant JSON content", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      choices: [{ message: { content: '{"area":375}' } }],
    }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(requestOpenRouterJson({
      apiKey: "test-key",
      model: "openai/gpt-5.6-sol",
      system: "system",
      input: "input",
      schemaName: "listing",
      schema: { type: "object" },
      maxTokens: 100,
    })).resolves.toBe('{"area":375}');

    const [, request] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(request.body));
    expect(request.headers).toMatchObject({ Authorization: "Bearer test-key" });
    expect(body.response_format).toMatchObject({ type: "json_schema", json_schema: { name: "listing", strict: true } });
    expect(body.messages).toEqual([{ role: "system", content: "system" }, { role: "user", content: "input" }]);
  });

  it("keeps provider status available for retry decisions", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: { message: "rate limited" } }), { status: 429 })));

    await expect(requestOpenRouterJson({
      apiKey: "test-key",
      model: "openai/gpt-5.6-sol",
      system: "system",
      input: "input",
      schemaName: "listing",
      schema: { type: "object" },
      maxTokens: 100,
    })).rejects.toMatchObject({ status: 429 } satisfies Partial<OpenRouterRequestError>);
  });

  it('uses required scalar fields for Anthropic and decodes only missing-value markers', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content: '{"recordType":"offer","area":-1,"propertyAge":0,"city":"","transactionType":"__not_stated__","price":900000}' } }] })));
    vi.stubGlobal('fetch', fetchMock);
    const text = await requestOpenRouterJson({ apiKey: 'test', model: 'anthropic/claude-sonnet-5.5', system: 'system', input: 'original ad', schemaName: 'listing', schema: propertyJsonSchema, maxTokens: 4096 });
    expect(JSON.parse(text)).toMatchObject({ area: null, propertyAge: 0, city: null, transactionType: null, price: 900000 });
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    const schema = body.response_format.json_schema.schema;
    expect(schema.properties.transactionType).toMatchObject({ type: 'string', enum: ['sale', 'rent', 'buy', 'rent_request', '__not_stated__'] });
    expect(schema.properties.area.type).toBe('number');
    expect(schema.required).toContain('recordType');
    expect(schema.required).toHaveLength(Object.keys(schema.properties).length);
    expect(Object.values(schema.properties).filter((field) => (field as Record<string, unknown>).anyOf || Array.isArray((field as Record<string, unknown>).type))).toHaveLength(0);
    expect(propertyJsonSchema.properties.area.anyOf).toHaveLength(2);
    expect(body.messages[1].content).toBe('original ad');
  });

  it('retains the provider rejection details needed to diagnose schema failures', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: { message: 'Provider returned error', metadata: { provider_name: 'Anthropic', raw: 'too many nullable parameters' } } }), { status: 400 })));
    await expect(requestOpenRouterJson({ apiKey: 'test', model: 'anthropic/test', system: 'system', input: 'input', schemaName: 'listing', schema: {}, maxTokens: 4096 })).rejects.toThrow('too many nullable parameters');
  });

  it('reports provider request id, finish reason and token usage for private telemetry', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      id: 'gen-abc', provider: 'OpenAI', usage: { prompt_tokens: 1200, completion_tokens: 340 },
      choices: [{ finish_reason: 'stop', message: { content: '{"area":223}' } }],
    }))));
    const onMeta = vi.fn();
    await requestOpenRouterJson({ apiKey: 'test', model: 'test', system: 'system', input: 'input', schemaName: 'listing', schema: {}, maxTokens: 100, onMeta });
    expect(onMeta).toHaveBeenCalledWith({ providerRequestId: 'gen-abc', provider: 'OpenAI', finishReason: 'stop', promptTokens: 1200, completionTokens: 340 });
  });

  it('rejects truncated JSON even if the returned prefix looks like valid data', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ choices: [{ finish_reason: 'length', message: { content: '{"area":223}' } }] }))));
    await expect(requestOpenRouterJson({ apiKey: 'test', model: 'test', system: 'system', input: 'input', schemaName: 'listing', schema: {}, maxTokens: 10 })).rejects.toThrow('token budget');
  });
});
