import { describe, expect, it, vi } from 'vitest';
import { extractPropertyWithServerAI } from './server-ai';

const aiPayload = {
  recordType: 'offer', transactionType: 'sale', propertyType: 'residential_land', customPropertyType: null,
  category: 'residential', city: 'الرياض', districts: ['الملقا'], area: 400, minimumArea: null, maximumArea: null,
  streetWidth: 15, facade: 'شمالية', facades: ['شمالية'], price: 4_800_000, priceBid: 4_000_000,
  maximumBudget: null, pricePerMeter: 12_000, targetPricePerMeter: null, priceType: 'net', bedrooms: null,
  minimumBedrooms: null, bathrooms: null, propertyAge: null, maximumPropertyAge: null, licenseNumber: null,
  falLicenseNumber: null, advertisementNumber: null, contactNumber: '966505257656', description: 'أرض سكنية',
  technicalRequirements: null, builtUpArea: null, floors: null, basementFloors: null, parkingPerBasement: null,
  parkingTotal: null, rentalOfferAmount: null, occupancyStatus: null, finishing: null, conversionPotential: null,
  transferTaxNote: null, missingFields: [], confidence: 0.9,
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
      new Response(JSON.stringify({ error: 'تم تجاوز حصة Gemini.' }), { status: 429 }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(extractPropertyWithServerAI('أرض للبيع', 100)).rejects.toThrow('تم تجاوز حصة Gemini');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
