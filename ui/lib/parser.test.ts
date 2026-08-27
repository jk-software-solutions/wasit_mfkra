import { describe, expect, it } from 'vitest';
import { parseListingText } from './parser';

describe('parseListingText', () => {
  it('extracts compact land plan ads with mixed price separators', () => {
    const parsed = parseListingText(`المخطط حي الخير الامراء
رقم المخطط3538
رقم القطعة 787878
بلك 855
المساحه780.2م
الشارع 20 شمالي
اطوالها 26.17×30.02
السعر1,000.000
على شور 950,000الف
مميزات الموقع موقع حيوي وقريب من الخدمات واصله الكهرباء
قدامي اثنين`);

    expect(parsed.kind).toBe('offer');
    expect(parsed.propertyType).toBe('land');
    expect(parsed.district).toBe('الخير الامراء');
    expect(parsed.fields.area).toBe(780.2);
    expect(parsed.fields.streetWidth).toBe(20);
    expect(parsed.fields.frontages).toBe('شمالية');
    expect(parsed.fields.planNo).toBe('3538');
    expect(parsed.fields.plotNo).toBe('787878');
    expect(parsed.fields.blockNo).toBe('855');
    expect(parsed.fields.lengths).toBe('26.17×30.02');
    expect(parsed.fields.electricity).toBe(true);
    expect(parsed.fields.meterPrice).toBe(1282);
    expect(parsed.priceAsk).toBe(1_000_000);
    expect(parsed.priceBid).toBe(950_000);
    expect(parsed.priceMode).toBe('bid');
    expect(parsed.priceAmbiguous).toBe(false);
  });

  it('keeps a phone number as contact data and never treats it as a price', () => {
    const parsed = parseListingText('أرض للبيع في الرياض للتواصل 0501234567');
    expect(parsed.contactNumber).toBe('966501234567');
    expect(parsed.priceAsk).toBeUndefined();
    expect(parsed.priceBid).toBeUndefined();
  });
});
