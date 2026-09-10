import { describe, expect, it } from "vitest";
import { normalizePropertyData } from "@/lib/normalize-property-data";
import { applyDeterministicGuards, buildGeminiExtractionInput } from "@/lib/property-ai-extraction";

describe("property AI extraction guards", () => {
  it("supplies Gemini with explicit scheme facts and retains them over a weak model response", () => {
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
      priceBid: 500,
      area: 6,
      streetWidth: 5,
      planNumber: "999",
      offerCapacity: null,
      description: "ملخص مختصر",
    }, text));

    expect(guarded).toMatchObject({
      city: null,
      districts: ["الخير"],
      locationKind: "scheme",
      propertyType: "residential_land",
      area: 604,
      streetWidth: 15,
      planNumber: "3482",
      price: null,
      priceBid: 500_000,
      offerCapacity: "مباشر مع المالك",
    });
    expect(guarded.description).toContain("الطبيعه شرط يوجد فديو");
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
      annualIncome: 150_000,
      priceBid: 150_000,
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
    expect(guarded.description).toContain("الدخل الشهري 11 الف");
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
      price: 750,
      area: 9,
      facades: [],
    }, text));

    expect(guarded).toMatchObject({
      city: "ملهم",
      propertyType: "residential_land",
      area: 900,
      streetWidth: 20,
      facades: ["جنوبية", "غربية"],
      lengths: "30×30",
      planNumber: "883",
      price: 750_000,
      offerCapacity: "مباشر مع المالك",
    });
  });
});
