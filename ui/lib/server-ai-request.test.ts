import { describe, expect, it, vi } from 'vitest';
import { extractPropertyWithServerAI, parsedListingFromServerAI } from './server-ai';
import type { ServerPropertyData } from './server-ai';

const aiPayload: ServerPropertyData = {
  recordType: 'offer', transactionType: 'sale', propertyType: 'residential_land', customPropertyType: null,
  category: 'residential', city: 'الرياض', districts: ['الملقا'], area: 400, minimumArea: null, maximumArea: null,
  streetWidth: 15, facade: 'شمالية', facades: ['شمالية'], price: 4_800_000, priceBid: 4_000_000,
  maximumBudget: null, pricePerMeter: 12_000, targetPricePerMeter: null, priceType: 'net', bedrooms: null,
  minimumBedrooms: null, bathrooms: null, propertyAge: null, maximumPropertyAge: null, apartmentsCount: null, licenseNumber: null,
  falLicenseNumber: null, advertisementNumber: null, contactNumber: '966505257656', description: 'أرض سكنية',
  technicalRequirements: null, builtUpArea: null, floors: null, basementFloors: null, parkingPerBasement: null,
  parkingTotal: null, rentalOfferAmount: null, occupancyStatus: null, finishing: null, conversionPotential: null,
  transferTaxNote: null, annualIncome: null, missingFields: [], confidence: 0.9,
};

describe('extractPropertyWithServerAI', () => {
  it('retries a transient failed request once', async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new TypeError('network unavailable'))
      .mockResolvedValueOnce(new Response(JSON.stringify(aiPayload), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(extractPropertyWithServerAI('أرض للبيع', 100)).resolves.toMatchObject({ area: 400 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not retry a quota response', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'تم تجاوز حصة AI.' }), { status: 429 }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(extractPropertyWithServerAI('أرض للبيع', 100)).rejects.toThrow('تم تجاوز حصة AI');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('rejects legacy local summaries instead of treating them as completed AI analysis', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ...aiPayload, analysisSource: 'local' })));
    vi.stubGlobal('fetch', fetchMock);
    await expect(extractPropertyWithServerAI('ad')).rejects.toThrow('لم يكتمل');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('sends a correlation id, keeps it on the result and quotes it in failures', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ ...aiPayload, requestId: 'ui-request-0001' }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: 'لم يكتمل تحليل الإعلان الآن. النص محفوظ؛ أعد المحاولة.', retryable: false, requestId: 'ui-request-0002', category: 'timeout' }), { status: 503 }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(extractPropertyWithServerAI('أرض للبيع', 1_000, 'ui-request-0001')).resolves.toMatchObject({ requestId: 'ui-request-0001' });
    expect(fetchMock.mock.calls[0][1].headers).toMatchObject({ 'x-request-id': 'ui-request-0001' });
    await expect(extractPropertyWithServerAI('أرض للبيع', 1_000, 'ui-request-0002')).rejects.toMatchObject({ message: expect.stringContaining('(مرجع: ui-reque'), category: 'timeout', retryable: false });
  });

  it('does not fire a second request after a slow proxy failure', async () => {
    const now = vi.spyOn(Date, 'now');
    let clock = 1_000_000;
    now.mockImplementation(() => clock);
    const fetchMock = vi.fn().mockImplementation(async () => {
      clock += 30_000;
      return new Response('<html>504 Gateway Time-out</html>', { status: 504 });
    });
    vi.stubGlobal('fetch', fetchMock);
    await expect(extractPropertyWithServerAI('ad', 65_000)).rejects.toThrow('تعذر تحليل النص');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    now.mockRestore();
  });

  it('leaves retries to the user when the server has exhausted both model attempts', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: 'النص محفوظ؛ أعد المحاولة.', retryable: false }), { status: 503 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(extractPropertyWithServerAI('ad')).rejects.toThrow('النص محفوظ');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('mapping AI prices to the editor', () => {
  it('does not invent a total or meter price from area', () => {
    const onlyMeter = parsedListingFromServerAI({ ...aiPayload, price: null, priceBid: null, pricePerMeter: 1350 }, 'offer');
    expect(onlyMeter.priceAsk).toBeUndefined();
    expect(onlyMeter.fields.meterPrice).toBe(1350);

    const onlyTotal = parsedListingFromServerAI({ ...aiPayload, price: 1_925_000, priceBid: null, pricePerMeter: null }, 'offer');
    expect(onlyTotal.priceAsk).toBe(1_925_000);
    expect(onlyTotal.fields.meterPrice).toBeUndefined();
  });

  it('labels a provider fallback as local instead of reviewed by AI', () => {
    const parsed = parsedListingFromServerAI({ ...aiPayload, analysisSource: 'local' }, 'offer');
    expect(parsed.confidence[0]).toContain('تحليل محلي');
    expect(parsed.confidence[0]).not.toContain('AI');
  });
});
