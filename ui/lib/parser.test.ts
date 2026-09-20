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

  it('does not convert an unlabeled Notere share-card amount into a property price', () => {
    const parsed = parseListingText(`أرض للبيع — حي الخير
━━━━━━━━━━━━━━
375 م²
3,375 ر.س
عرض بيع أرض في مخطط الخير رقم 3543. تبلغ مساحة الأرض 375 مترًا مربعًا وتقع على شارع بعرض 15 مترًا باتجاه شمالي. العقار متاح للبيع على السوم، والتواصل مباشر مع المالك.
━━━━━━━━━━━━━━
الوسيط: abdullah M al omran — 966503477420
رخصة فال: 777777
التفاصيل والصورة
https://notere.net/s/2HCwRwqtNZLZ7Ncfv1uI_kKfcru5SATTvlFQJnXN2TA`);

    expect(parsed.kind).toBe('offer');
    expect(parsed.district).toBe('الخير');
    expect(parsed.fields.area).toBe(375);
    expect(parsed.priceAsk).toBeUndefined();
    expect(parsed.priceBid).toBeUndefined();
    expect(parsed.priceAmbiguous).toBe(true);
  });

  it('extracts an attached scheme number while keeping an unpriced bid status blank', () => {
    const parsed = parseListingText(`*ارض للبيع مخطط الخير٣٥٤٣*
المساحة: 375 م²
الشارع: 15م شمالي
السعر: على السوم
مباشر مع المالك ✔️
📍 الموقع:
https://maps.google.com/?q=25.0823517,46.4689217`);

    expect(parsed).toMatchObject({
      kind: 'offer',
      propertyType: 'land',
      district: 'الخير',
      priceAsk: undefined,
      priceBid: undefined,
      priceAmbiguous: true,
    });
    expect(parsed.fields).toMatchObject({
      locationKind: 'scheme',
      planNo: '3543',
      area: 375,
      streetWidth: 15,
      frontages: 'شمالية',
      offerCapacity: 'مع المالك',
    });
  });

  it('does not invent a city when the message only names a district', () => {
    const parsed = parseListingText('مطلوب فيلا شراء في حي النخيل');
    expect(parsed.city).toBe('');
    expect(parsed.district).toBe('النخيل');
  });

  it('keeps per-meter sale and bid rates separate from totals and extracts the map-ready land details', () => {
    const parsed = parseListingText(`للبيع أرض سكنية في حي الملقا بمدينة الرياض.
المساحة 400 م².
على شارع شمالي 15 م.
الأضلاع: 30 × 13 م.
https://maps.google.com/?q=24.783001,46.573837
السوم 10,000 ريال للمتر.
البيع 12,000 ريال للمتر.
https://wa.me/966505257656`);

    expect(parsed.kind).toBe('offer');
    expect(parsed.propertyType).toBe('land');
    expect(parsed.category).toBe('residential');
    expect(parsed.city).toBe('الرياض');
    expect(parsed.district).toBe('الملقا');
    expect(parsed.fields).toMatchObject({
      area: 400,
      streetWidth: 15,
      frontages: 'شمالية',
      lengths: '30×13',
      meterPrice: 12_000,
    });
    expect(parsed.priceAsk).toBe(4_800_000);
    expect(parsed.priceBid).toBe(4_000_000);
    expect(parsed.contactNumber).toBe('966505257656');
  });

  it('extracts annual income and a spoken million-plus-thousands bid from a building offer', () => {
    const parsed = parseListingText(`عمارة مجددة بالكامل مساحتها 223م شارع 10 م باليمامة
دخلها السنوي 133 الف
الدخل الشهري 11 الف
5 شقق و 6 عدادات كهرباء
عمر العقار 10 سنوات
وصل السوم مليون و150 الف
للاستفسار واتس 0564115462`);

    expect(parsed.propertyType).toBe('building');
    expect(parsed.fields).toMatchObject({
      area: 223,
      streetWidth: 10,
      annualIncome: 133_000,
      apartmentsCount: 5,
      age: 10,
    });
    expect(parsed.priceBid).toBe(1_150_000);
    expect(parsed.contactNumber).toBe('966564115462');
  });

  it('keeps a building as the advertised property when apartment units are mentioned', () => {
    const parsed = parseListingText(`للبيع عمارة سكنية في حي اليمامة
مساحتها 223م وعلى شارع 10م
تتكون من 5 شقق و6 عدادات كهرباء
مباشرة مع المالك`);

    expect(parsed.propertyType).toBe('building');
    expect(parsed.category).toBe('residential');
    expect(parsed.fields).toMatchObject({ apartmentsCount: 5, offerCapacity: 'مع المالك' });
  });

  it('keeps an explicitly stated land type and Arabic-digit plan details on the first pass', () => {
    const parsed = parseListingText(`للبيع ارض في ملهم
مخطط ٨٨٣
زاوية شوارع مساحة ٩٠٠م
شارع ٢٠ جنوبي ٢٠ غربي
الاطوال ٣٠ في ٣٠
البيع / ٧٥٠ الف
مباشر مع المالك`);

    expect(parsed.propertyType).toBe('land');
    expect(parsed.city).toBe('ملهم');
    expect(parsed.fields).toMatchObject({ area: 900, planNo: '883', streetWidth: 20, frontages: 'جنوبية، غربية' });
    expect(parsed.priceAsk).toBe(750_000);
    expect(parsed.fields.offerCapacity).toBe('مع المالك');
  });

  it('extracts a named scheme, direct-owner capacity, and broker shorthand price without waiting for AI', () => {
    const parsed = parseListingText(`مخطط الخيـر
رقم المخطط ٣٤٨٢ الدكاتره
مساحة ٦٠٤م
شارع ١٥ جنوبي
الطبيعه شرط يوجد فديو
السوم / ٥٠٠
البيع فرق السوم شور
مباشر مع المالك
https://maps.app.goo.gl/PzgbujmsSfwPkj99A?g_st=iw`);

    expect(parsed.propertyType).toBe('land');
    expect(parsed.district).toBe('الخير');
    expect(parsed.fields).toMatchObject({ locationKind: 'scheme', planNo: '3482', area: 604, streetWidth: 15, frontages: 'جنوبية', offerCapacity: 'مع المالك' });
    expect(parsed.priceBid).toBe(500_000);
    expect(parsed.priceAsk).toBeUndefined();
    expect(parsed.notes).toContain('الطبيعه شرط يوجد فديو');
  });

  it('handles Arabic grouped amounts, dual streets, offer IDs, and WhatsApp contact names', () => {
    const parsed = parseListingText(`حي الصواري - جدة
أرض
١٬٩٢٥٬٠٠٠ مليون ريال
سعر المتر ب ١٣٥٠ ريال
قطعة رقم ١٣١
بمساحة ١٣٧٥ م٢
على شارعين ١٦،١٦م
رقم العرض ktvj700
العرض للمشتري
سعود الشدادي
http://wa.me/+966556540123`);

    expect(parsed.kind).toBe('offer');
    expect(parsed.propertyType).toBe('land');
    expect(parsed.city).toBe('جدة');
    expect(parsed.district).toBe('الصواري');
    expect(parsed.fields).toMatchObject({
      area: 1375,
      streetWidth: 16,
      meterPrice: 1350,
      plotNo: '131',
      advertisementNo: 'ktvj700',
      offerCapacity: 'العرض للمشتري',
    });
    expect(parsed.priceAsk).toBe(1_925_000);
    expect(parsed.contactNumber).toBe('966556540123');
    expect(parsed.contactName).toBe('سعود الشدادي');
  });

  it('keeps a detailed apartment sale as an offer when its asking price starts with مطلوب', () => {
    const parsed = parseListingText(`مع المباشر - حي الرمال
مجمع الرمز (كمباوند)
شقق مودرن
مساحه في الصك ١٤٦
مساحه اجماليه مع المدخل الخاص والحديقه ٢٠٤
دور ارضي
٣ غرف نوم
٣ حمامات
البيع كل الشقه بالاثاث
مطلوب
مليون و100 الف
قابل للتفاوض`);

    expect(parsed.kind).toBe('offer');
    expect(parsed.status).toBe('for_sale');
    expect(parsed.propertyType).toBe('apartment');
    expect(parsed.category).toBe('residential');
    expect(parsed.district).toBe('الرمال');
    expect(parsed.fields).toMatchObject({ area: 146, bedrooms: 3, bathrooms: 3, offerCapacity: 'مع المباشر' });
    expect(parsed.priceAsk).toBe(1_100_000);
  });
});
