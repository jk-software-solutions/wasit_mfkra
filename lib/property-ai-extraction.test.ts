import { describe, expect, it } from "vitest";
import { normalizePropertyData } from "@/lib/normalize-property-data";
import { applyDeterministicGuards, buildGeminiExtractionInput } from "@/lib/property-ai-extraction";

describe("property AI extraction guards", () => {
  it("supplies Gemini with explicit scheme facts and fills only its blank fields", () => {
    const text = `مخطط الخيـر
رقم المخطط ٣٤٨٢ الدكاتره
مساحة ٦٠٤م
شارع ١٥ جنوبي
الطبيعه شرط يوجد فديو
السوم / ٥٠٠
البيع فرق السوم شور
مباشر مع المالك`;

    const input = buildGeminiExtractionInput(text);
    expect(input).toContain("رسالة الوسيط الأصلية");
    expect(input).toContain('"district": "الخير"');
    expect(input).toContain('"priceBid": 500000');

    const guarded = normalizePropertyData(applyDeterministicGuards({
      city: "الرياض",
      districts: ["بلدية المعذر"],
      propertyType: "other",
      price: 500_000,
      priceBid: 500_000,
      area: 604,
      streetWidth: 15,
      planNumber: "3482",
      offerCapacity: null,
      description: "ملخص مختصر",
    }, text));

    expect(guarded).toMatchObject({
      city: null,
      districts: ["الخير"],
      locationKind: "scheme",
      propertyType: "land",
      area: 604,
      streetWidth: 15,
      planNumber: "3482",
      price: null,
      priceBid: 500_000,
      offerCapacity: "مع المالك",
    });
    expect(guarded.description).toContain("السوم 500,000 ر.س");
  });

  it("keeps annual income and spoken million-plus-thousands bid exact", () => {
    const text = `عمارة مجددة بالكامل مساحتها 223م شارع 10 م باليمامة
دخلها السنوي 133 الف
الدخل الشهري 11 الف
5 شقق و 6 عدادات كهرباء
عمر العقار 10 سنوات
وصل السوم مليون و150 الف
للاستفسار واتس 0564115462`;

    const guarded = normalizePropertyData(applyDeterministicGuards({
      propertyType: "building",
      annualIncome: 133_000,
      priceBid: 1_150_000,
      description: "اختصره النموذج",
    }, text));

    expect(guarded).toMatchObject({
      propertyType: "building",
      area: 223,
      streetWidth: 10,
      annualIncome: 133_000,
      propertyAge: 10,
      priceBid: 1_150_000,
      contactNumber: "966564115462",
    });
    expect(guarded.description).toContain("الدخل السنوي 133,000 ر.س");
  });

  it("keeps a building distinct from its apartment units and preserves their count", () => {
    const text = `للبيع عمارة مجددة بالكامل في حي اليمامة
مساحتها 223م شارع 10 م
تتكون من 5 شقق و6 عدادات كهرباء
مباشرة مع المالك`;
    const guarded = normalizePropertyData(applyDeterministicGuards({
      propertyType: "apartment",
      category: null,
      apartmentsCount: null,
      description: "عمارة مكونة من وحدات سكنية.",
      offerCapacity: "مباشر مع المالك",
    }, text));

    expect(guarded).toMatchObject({
      propertyType: "building",
      category: "residential",
      apartmentsCount: 5,
      offerCapacity: "مع المالك",
    });
  });

  it("keeps an explicitly named town instead of an AI-invented parent city", () => {
    const text = `للبيع ارض في ملهم
مخطط ٨٨٣
زاوية شوارع مساحة ٩٠٠م
شارع ٢٠ جنوبي ٢٠ غربي
الاطوال ٣٠ في ٣٠
البيع / ٧٥٠ الف
مباشر مع المالك`;

    const guarded = normalizePropertyData(applyDeterministicGuards({
      city: "الرياض",
      propertyType: "other",
      price: 750_000,
      area: 900,
      facades: [],
    }, text));

    expect(guarded).toMatchObject({
      city: "ملهم",
      propertyType: "land",
      area: 900,
      streetWidth: 20,
      facades: ["جنوبية", "غربية"],
      lengths: "30×30",
      planNumber: "883",
      price: 750_000,
      offerCapacity: "مع المالك",
    });
  });

  it("keeps grouped Arabic price facts and creates a professional fallback note", () => {
    const text = `حي الصواري - جدة
أرض
١٬٩٢٥٬٠٠٠ مليون ريال
سعر المتر ب ١٣٥٠ ريال
قطعة رقم ١٣١
بمساحة ١٣٧٥ م٢
على شارعين ١٦،١٦م
رقم العرض ktvj700
العرض للمشتري
سعود الشدادي
http://wa.me/+966556540123`;

    const guarded = normalizePropertyData(applyDeterministicGuards({
      city: "الرياض",
      districts: [],
      propertyType: "other",
      area: 1375,
      streetWidth: 16,
      price: 1_925_000,
      pricePerMeter: 1350,
      description: text,
    }, text));

    expect(guarded).toMatchObject({
      city: "جدة",
      districts: ["الصواري"],
      propertyType: "land",
      area: 1375,
      streetWidth: 16,
      price: 1_925_000,
      pricePerMeter: 1350,
      plotNumber: "131",
      advertisementNumber: "ktvj700",
      contactNumber: "966556540123",
      ownerName: "سعود الشدادي",
      offerCapacity: "العرض للمشتري",
    });
    expect(guarded.description).toContain("السعر المطلوب 1,925,000 ر.س");
    expect(guarded.description).not.toContain("http");
  });

  it("preserves a complete Gemini interpretation of a detailed apartment sale", () => {
    const text = `مع المباشر - حي الرمال
مجمع الرمز (كمباوند)
شقق مودرن
مساحه في الصك ١٤٦
مساحه اجماليه مع المدخل الخاص والحديقه ٢٠٤
دور ارضي
٣ غرف نوم (وحده ماستر)
٣ حمامات
صالة مع طاولة طعام
مطبخ راكب ومجهز
مدخل جانبي خاص
حديقة داخل الشقه
واجهة شمالية
موقف خاص
ادارة ملاك من قبل شركة جسار
البيع كل الشقه بالاثاث
غير شامل بعض الأغراض الشخصيه
مطلوب مليون و100 الف
قابل للتفاوض`;

    const guarded = normalizePropertyData(applyDeterministicGuards({
      recordType: "offer",
      transactionType: "sale",
      propertyType: "apartment",
      category: "residential",
      districts: ["الرمال"],
      area: 146,
      bedrooms: 3,
      bathrooms: 3,
      price: 1_100_000,
      description: "شقة حديثة للبيع مع تفاصيل المجمع والتجهيزات.",
    }, text));

    expect(guarded).toMatchObject({
      recordType: "offer",
      transactionType: "sale",
      propertyType: "apartment",
      category: "residential",
      districts: ["الرمال"],
      area: 146,
      bedrooms: 3,
      bathrooms: 3,
      price: 1_100_000,
      offerCapacity: "مع المباشر",
    });
    expect(guarded.description).toContain("تفاصيل المجمع");
  });

  it("does not overwrite populated Gemini semantic fields with parser guesses", () => {
    const text = `عرض عقار في حي النرجس
مساحة 500 م
السعر 900 الف`;
    const guarded = normalizePropertyData(applyDeterministicGuards({
      recordType: "offer",
      transactionType: "sale",
      propertyType: "villa",
      area: 510,
      price: 925_000,
      districts: ["النرجس"],
      description: "فيلا معروضة للبيع في حي النرجس بمساحة 510 م² وسعر 925,000 ر.س.",
    }, text));

    expect(guarded).toMatchObject({
      propertyType: "villa",
      area: 510,
      price: 925_000,
      districts: ["النرجس"],
    });
  });

  it("does not trust a broker card's standalone display amount as the listing price", () => {
    const text = `أرض للبيع — حي الخير
━━━━━━━━━━━━━━
375 م²
3,375 ر.س
عرض بيع أرض في مخطط الخير رقم 3543. تبلغ مساحة الأرض 375 مترًا مربعًا وتقع على شارع بعرض 15 مترًا باتجاه شمالي. العقار متاح للبيع على السوم، والتواصل مباشر مع المالك.
━━━━━━━━━━━━━━
الوسيط: abdullah M al omran — 966503477420
رخصة فال: 777777
التفاصيل والصورة
https://notere.net/s/2HCwRwqtNZLZ7Ncfv1uI_kKfcru5SATTvlFQJnXN2TA`;

    const guarded = normalizePropertyData(applyDeterministicGuards({
      price: 3375,
      priceBid: 3375,
      pricePerMeter: 9,
      ownerName: "تام العقارية",
      contactNumber: "966503477420",
      description: "السعر 3,375 ريال والتواصل مع الوسيط.",
    }, text));

    expect(guarded).toMatchObject({
      districts: ["الخير"],
      area: 375,
      price: null,
      priceBid: null,
      pricePerMeter: null,
      ownerName: null,
      contactNumber: null,
    });
    expect(guarded.description).not.toContain("3,375");
  });

  it("keeps a bid-status-only source ad free of inferred prices", () => {
    const text = `*ارض للبيع مخطط الخير٣٥٤٣*
المساحة: 375 م²
الشارع: 15م شمالي
السعر: على السوم
مباشر مع المالك ✔️
📍 الموقع:
https://maps.google.com/?q=25.0823517,46.4689217`;

    const guarded = normalizePropertyData(applyDeterministicGuards({
      propertyType: "other",
      price: 3543,
      priceBid: 375,
      pricePerMeter: 15,
      description: "عرض بسعر 3,543 ريال.",
    }, text));

    expect(guarded).toMatchObject({
      propertyType: "land",
      districts: ["الخير"],
      locationKind: "scheme",
      planNumber: "3543",
      area: 375,
      streetWidth: 15,
      price: null,
      priceBid: null,
      pricePerMeter: null,
    });
  });
});
