import { describe, expect, it } from "vitest";
import { defaultPropertyData } from "@/lib/property-schema";
import { auditMonetaryEvidence, hasAmbiguousPriceScale } from "@/lib/price-evidence";
import { canonicalMissingField, reconcileReviewFlags, reviewWarnings } from "@/lib/review-warnings";

const offer = { ...defaultPropertyData, recordType: "offer" as const, transactionType: "sale" as const, propertyType: "land" as const, city: "الرياض", districts: ["الياسمين"] };

describe("monetary evidence", () => {
  it("accepts amounts written with an explicit unit, grouped digits or broker composites", () => {
    expect(auditMonetaryEvidence({ priceBid: 500_000 }, "أرض للبيع السوم 500 ألف")[0]).toMatchObject({ status: "stated", sourceToken: "500" });
    expect(auditMonetaryEvidence({ price: 900_000 }, "المطلوب:900,000(السعر كامل مع المديونيه) عليها بنك 620")[0]).toMatchObject({ status: "stated" });
    expect(auditMonetaryEvidence({ priceBid: 1_150_000 }, "السوم مليون و150 ألف")[0]).toMatchObject({ status: "stated" });
    expect(auditMonetaryEvidence({ priceBid: 1_150_000 }, "السوم 1 مليون و150 الف")[0]).toMatchObject({ status: "stated" });
    expect(auditMonetaryEvidence({ price: 2_800_000 }, "الصافي 2.8 مليون")[0]).toMatchObject({ status: "stated" });
    expect(auditMonetaryEvidence({ price: 10_000_000 }, "مطلوب ١٠ مليون ريال")[0]).toMatchObject({ status: "stated" });
  });

  it("flags a total that was scaled from a bare number without a unit", () => {
    const evidence = auditMonetaryEvidence({ priceBid: 500_000 }, "عرض أرض في حي تجريبي. السوم 500.");
    expect(evidence[0]).toMatchObject({ field: "priceBid", status: "scaled_bare_number", sourceToken: "500" });
    expect(hasAmbiguousPriceScale(evidence)).toBe(true);
  });

  it("flags a small bare sale total copied as-is, but not rent or per-meter amounts", () => {
    expect(auditMonetaryEvidence({ priceBid: 500 }, "السوم 500")[0]).toMatchObject({ status: "bare_small_number" });
    expect(auditMonetaryEvidence({ price: 2_500, transactionType: "rent" }, "الإيجار الشهري 2500")[0]).toMatchObject({ status: "stated" });
    expect(auditMonetaryEvidence({ pricePerMeter: 1_350 }, "سعر المتر 1350 ريال")[0]).toMatchObject({ status: "stated" });
  });

  it("does not treat an area in metres as the origin of a scaled price", () => {
    const evidence = auditMonetaryEvidence({ price: 375_000 }, "أرض 375 م² السعر على السوم");
    expect(evidence[0].status).toBe("unverified");
    expect(hasAmbiguousPriceScale(evidence)).toBe(false);
  });
});

describe("review warnings contract", () => {
  it("maps model field identifiers to fixed Arabic labels in a canonical order", () => {
    const first = reviewWarnings({ ...offer, city: null, districts: [], missingFields: ["city", "priceBid"] }, "أرض للبيع");
    const second = reviewWarnings({ ...offer, city: null, districts: [], missingFields: ["priceBid", "city"] }, "أرض للبيع");
    expect(first).toEqual(second);
    expect(first.map((flag) => flag.code)).toEqual(["location_unknown", "missing:priceBid", "missing:city"]);
    for (const flag of first) expect(flag.label).not.toMatch(/[a-z]/i);
  });

  it("drops warnings for fields the final data already contains and unknown free text", () => {
    const flags = reviewWarnings({ ...offer, missingFields: ["city", "district", "the model felt unsure", "رقم الإعلان العقاري"] }, "أرض للبيع");
    expect(flags.map((flag) => flag.code)).toEqual(["missing:advertisementNumber"]);
    expect(canonicalMissingField("the model felt unsure")).toBeNull();
    expect(canonicalMissingField("priceUnit")).toBe("priceUnit");
    expect(canonicalMissingField("مساحة البناء")).toBe("builtUpArea");
    expect(canonicalMissingField("سعر المتر")).toBe("pricePerMeter");
  });

  it("marks an unknown transaction as an assumed default instead of a silent sale", () => {
    const flags = reviewWarnings({ ...offer, transactionType: null }, "أرض في حي الياسمين");
    expect(flags[0]).toMatchObject({ code: "transaction_unknown" });
    expect(flags[0].label).toContain("للبيع");
    expect(reviewWarnings({ ...offer, recordType: "request", transactionType: null }, "عميل يبي أرض")[0].label).toContain("شراء");
  });

  it("explains an ambiguous shorthand amount with its source token", () => {
    const scaled = reviewWarnings({ ...offer, priceBid: 500_000, priceType: "unknown" }, "أرض الياسمين السوم 500");
    expect(scaled[0]).toMatchObject({ code: "price_scale_ambiguous" });
    expect(scaled[0].label).toContain("«500»");
    expect(scaled[0].label).toContain("500,000");
    expect(scaled.some((flag) => flag.code === "price_intent_unknown")).toBe(false);

    const explicit = reviewWarnings({ ...offer, priceBid: 500_000, priceType: "negotiable" }, "أرض الياسمين السوم 500 ألف");
    expect(explicit.some((flag) => flag.code === "price_scale_ambiguous")).toBe(false);
  });

  it("keeps unpriced, missing-land-area and unverified-amount hints distinct", () => {
    expect(reviewWarnings({ ...offer, priceType: null }, "أرض للبيع السعر على السوم").map((flag) => flag.code)).toContain("unpriced");
    expect(reviewWarnings({ ...offer, propertyType: "villa", builtUpArea: 300 }, "فيلا مساحة المبنى 300").map((flag) => flag.code)).toContain("land_area_missing");
    expect(reviewWarnings({ ...offer, price: 10_000_000 }, "المطلوب عشرة ملايين").map((flag) => flag.code)).toContain("amount_unverified");
  });

  it("removes location warnings once the draft has a city or district", () => {
    const flags = reviewWarnings({ ...offer, city: null, districts: [], missingFields: ["city", "districts"] }, "أرض للبيع");
    expect(flags.map((flag) => flag.code)).toEqual(["location_unknown", "missing:city", "missing:districts"]);
    expect(reconcileReviewFlags(flags, { city: "الرياض", district: "" }).map((flag) => flag.code)).toEqual(["missing:districts"]);
    expect(reconcileReviewFlags(flags, { city: "الرياض", district: "الملقا" })).toEqual([]);
  });
});
