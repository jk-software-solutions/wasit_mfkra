import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OpenRouterRequestError } from './openrouter';

const state = vi.hoisted(() => ({ request: vi.fn(), key: vi.fn(), log: vi.fn() }));
vi.mock('@/lib/app-auth', () => ({ requireAuthenticatedRequest: async () => ({ user: { id: 'demo' }, response: null }) }));
vi.mock('@/lib/events', () => ({ logAppEvent: state.log }));
vi.mock('@/lib/server-ai-keys', () => ({ getServerAiKey: state.key }));
vi.mock('@/lib/openrouter', async (importOriginal) => ({
  ...await importOriginal<typeof import('./openrouter')>(),
  requestOpenRouterJson: state.request,
  openRouterModelCandidates: () => ['test-primary', 'anthropic/test-fallback'],
}));

const answer = JSON.stringify({ recordType: 'offer', transactionType: 'sale', propertyType: 'building', area: 223, apartmentsCount: 5,
  priceBid: 1150000, description: 'عمارة سكنية مجددة تتضمن خمس شقق مؤجرة شهرياً، مع ستة عدادات كهرباء وإمكانية البناء على السطح مستقبلاً.' });
async function analyze() {
  const { POST } = await import('../app/api/extract-property/route');
  return POST(new Request('http://localhost/api/extract-property', { method: 'POST', body: JSON.stringify({ text: 'عمارة باليمامة بالرياض، خمس شقق مؤجرة، السوم مليون و150 ألف.' }) }));
}

describe('property extraction failure recovery', () => {
  beforeEach(() => {
    vi.resetModules();
    state.request.mockReset();
    state.log.mockReset();
    state.key.mockReturnValue('test-key');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

  it('tries the next AI model when the primary returns malformed JSON', async () => {
    state.request.mockResolvedValueOnce('{incomplete').mockResolvedValueOnce(answer);
    const response = await analyze();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ analysisSource: 'openrouter', propertyType: 'building', apartmentsCount: 5 });
    expect(state.request.mock.calls.map(([call]) => call.model)).toEqual(['test-primary', 'anthropic/test-fallback']);
  });

  it('tries the next model after schema validation fails', async () => {
    state.request.mockResolvedValueOnce(answer.replace('"offer"', '"invalid"')).mockResolvedValueOnce(answer);
    expect((await analyze()).status).toBe(200);
    expect(state.request).toHaveBeenCalledTimes(2);
  });

  it('keeps enough time for a fallback model after a slow primary times out', async () => {
    vi.useFakeTimers();
    state.request.mockImplementationOnce(() => new Promise(() => {})).mockResolvedValueOnce(answer);
    const pending = analyze();
    await vi.advanceTimersByTimeAsync(28001);
    const response = await pending;
    expect(response.status).toBe(200);
    expect(state.request).toHaveBeenCalledTimes(2);
    expect(state.request.mock.calls[1][0].model).toBe('anthropic/test-fallback');
  });

  it('returns an explicit failure without guessed fields or a local summary when both models fail', async () => {
    state.request.mockRejectedValue(new Error('Provider failed'));
    const response = await analyze();
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: expect.stringContaining('النص محفوظ'), retryable: false, requestId: expect.stringMatching(/^[0-9a-f-]{36}$/), category: 'unknown' });
    expect(state.request).toHaveBeenCalledTimes(2);
  });

  it('correlates the UI request id with the event and names the model that actually failed', async () => {
    state.request.mockRejectedValueOnce(new Error('Provider failed')).mockRejectedValueOnce(new OpenRouterRequestError('OpenRouter 502: upstream down', 502));
    const { POST } = await import('../app/api/extract-property/route');
    const response = await POST(new Request('http://localhost/api/extract-property', {
      method: 'POST', headers: { 'x-request-id': 'ui-request-0001' }, body: JSON.stringify({ text: 'عمارة باليمامة بالرياض، السوم مليون و150 ألف.' }),
    }));
    expect(response.status).toBe(503);
    expect(response.headers.get('x-request-id')).toBe('ui-request-0001');
    expect(await response.json()).toMatchObject({ requestId: 'ui-request-0001', category: 'provider_unavailable', retryable: true });
    const event = state.log.mock.calls.at(-1)?.[0];
    expect(event).toMatchObject({ type: 'ai_extract_failed', metadata: { requestId: 'ui-request-0001', model: 'anthropic/test-fallback', category: 'provider_unavailable', inputLength: expect.any(Number) } });
    expect(event.metadata.attempts.map((attempt: { model: string; category: string }) => [attempt.model, attempt.category]))
      .toEqual([['test-primary', 'unknown'], ['anthropic/test-fallback', 'provider_unavailable']]);
    expect(event.metadata.inputFingerprint).toMatch(/^[0-9a-f]{16}$/);
    expect(JSON.stringify(event.metadata)).not.toContain('اليمامة');
  });

  it('reports a provider credit problem without retrying and records provider request ids', async () => {
    state.request.mockRejectedValue(new OpenRouterRequestError('OpenRouter 402: insufficient credits', 402, null, 'gen-123'));
    const response = await analyze();
    expect(await response.json()).toMatchObject({ category: 'credits', retryable: false, error: expect.stringContaining('النص محفوظ') });
    expect(state.log.mock.calls.at(-1)?.[0].metadata.attempts[0]).toMatchObject({ status: 402, providerRequestId: 'gen-123' });
  });

  it('keeps a shorthand amount visible but uncertain instead of publishing a silent scale', async () => {
    state.request.mockResolvedValueOnce(answer.replace('"priceBid":1150000', '"priceBid":500000'));
    const { POST } = await import('../app/api/extract-property/route');
    const response = await POST(new Request('http://localhost/api/extract-property', { method: 'POST', body: JSON.stringify({ text: 'عمارة باليمامة بالرياض، خمس شقق. السوم 500.' }) }));
    const body = await response.json();
    expect(body).toMatchObject({ priceBid: 500000, priceType: 'unknown', requestId: expect.any(String) });
    expect(body.reviewFlags[0]).toMatchObject({ code: 'price_scale_ambiguous' });
    expect(body.reviewFlags[0].label).toContain('«500»');
    expect(state.log.mock.calls.at(-1)?.[0].metadata).toMatchObject({ priceScaleAmbiguous: true, reviewCodes: expect.arrayContaining(['price_scale_ambiguous']), attempts: [expect.objectContaining({ outcome: 'ok', model: 'test-primary' })] });
  });

  it('does not call a provider when the broker already closed the request', async () => {
    state.request.mockResolvedValue(answer);
    const { POST } = await import('../app/api/extract-property/route');
    const response = await POST(new Request('http://localhost/api/extract-property', { method: 'POST', signal: AbortSignal.abort(), body: JSON.stringify({ text: 'عمارة باليمامة' }) }));
    expect(response.status).toBe(503);
    expect(state.request).not.toHaveBeenCalled();
    expect(state.log.mock.calls.at(-1)?.[0]).toMatchObject({ type: 'ai_extract_abandoned', metadata: { category: 'client_aborted' } });
  });

  it('does not substitute local results when no provider key is configured', async () => {
    state.key.mockReturnValue(null);
    const response = await analyze();
    expect(response.status).toBe(503);
    expect(state.request).not.toHaveBeenCalled();
    expect(await response.json()).not.toHaveProperty('propertyType');
  });
});
