import { normalizeArabic, parseListingText } from "@/ui/lib/parser";

const explicitPropertyPattern = /(?:^|\s)(?:ارض|الارض|قطعه|القطعه|فيلا|الفيلا|فله|الفله|فلتين|فيلتين|فيلاين|فلل|شقه|الشقه|شقتين|شقق|عماره|العماره|عمارتين|عمائر|دور|الدور|دورين|ادوار|طابق|طوابق|بلك|البلك|مستودع|المستودع|استراحه|الاستراحه|شاليه|مكتب|المكتب|مكتبي|محل|المحل|مزرعه|المزرعه|مزرعتين|مزارع|برج|البرج|برجين|ابراج)(?=\s|$|[،,.!?؟])/;
const landStructurePattern = /(?:مخطط|رقم\s*المخطط|رقم\s*القطع[ههة]|الاطوال|الأطوال|الاضلاع|الأضلاع)/;

export function schemaPropertyType(value: string) {
  const map: Record<string, string> = {
    land: "residential_land", villa: "villa", apartment: "apartment", building: "building", block: "block",
    warehouse: "warehouse", rest_house: "rest_house", office: "office", shop: "shop", farm: "farm", tower: "tower", floor: "floor", other: "other",
  };
  return map[value] ?? "other";
}

function normalizedSource(text: string) {
  return normalizeArabic(text).replace(/\s+/g, " ").trim();
}

function propertyTypeIsExplicit(text: string) {
  const normalized = normalizedSource(text);
  return explicitPropertyPattern.test(normalized) || /مبن[ىي]\s+مكتبي/.test(normalized) || landStructurePattern.test(normalized);
}

function sourceMentions(value: unknown, text: string): value is string {
  if (typeof value !== "string" || !value.trim()) return false;
  const source = normalizedSource(text);
  const candidate = normalizedSource(value).replace(/^(?:حي|مدينة|مدينه)\s+/, "");
  return candidate.length > 1 && source.includes(candidate);
}

function modelLocationValues(value: unknown, text: string) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => sourceMentions(item, text))
    .map((item) => item.trim())
    .filter((item, index, entries) => entries.indexOf(item) === index);
}

/**
 * Gives Gemini machine-detected, explicitly stated facts as a cross-check.
 * The raw broker message remains authoritative, so weak regex hints cannot
 * manufacture a fact that is not visible in the original text.
 */
export function buildGeminiExtractionInput(text: string) {
  const parsed = parseListingText(text);
  const fields = parsed.fields;
  const evidence: Record<string, unknown> = {
    kind: parsed.kind,
    transaction: parsed.status,
  };

  if (propertyTypeIsExplicit(text)) evidence.propertyType = schemaPropertyType(parsed.propertyType);
  if (parsed.city) evidence.city = parsed.city;
  if (parsed.district) evidence.district = parsed.district;
  if (fields.locationKind) evidence.locationKind = fields.locationKind;
  if (parsed.contactNumber) evidence.contactNumber = parsed.contactNumber;
  if (parsed.priceAsk !== undefined && !parsed.priceAmbiguous) evidence.price = parsed.priceAsk;
  if (parsed.priceBid !== undefined && !parsed.priceAmbiguous) evidence.priceBid = parsed.priceBid;

  const fieldMap: Record<string, string> = {
    area: "area", areaMin: "minimumArea", areaMax: "maximumArea", streetWidth: "streetWidth",
    lengths: "lengths", planNo: "planNumber", blockNo: "blockNumber", plotNo: "plotNumber",
    meterPrice: "pricePerMeter", frontages: "facades", bedrooms: "bedrooms", bathrooms: "bathrooms",
    age: "propertyAge", floors: "floors", builtUpArea: "builtUpArea", basementFloors: "basementFloors",
    parkingPerBasement: "parkingPerBasement", parkingTotal: "parkingTotal", annualIncome: "annualIncome",
    offerCapacity: "offerCapacity",
  };
  for (const [field, target] of Object.entries(fieldMap)) {
    const value = fields[field];
    if (value !== undefined) evidence[target] = value;
  }

  return [
    "رسالة الوسيط الأصلية - هي مصدر الحقيقة الوحيد:",
    text.trim(),
    "نتائج آلية مساعدة من النص. راجعها مقابل الرسالة ولا تحذف أي حقيقة صريحة منها:",
    JSON.stringify(evidence, null, 2),
  ].join("\n\n");
}

export function applyDeterministicGuards(aiValue: unknown, text: string) {
  const source = aiValue && typeof aiValue === "object" ? { ...(aiValue as Record<string, unknown>) } : {};
  const local = parseListingText(text);
  const localFields = local.fields;

  if (local.contactNumber) source.contactNumber = local.contactNumber;

  // Keep only locations that can be evidenced in the broker's message. This
  // blocks common reverse-geocoding/AI mistakes such as municipality names.
  source.city = local.city || (sourceMentions(source.city, text) ? source.city.trim() : null);
  source.districts = local.district ? [local.district] : modelLocationValues(source.districts, text);
  source.locationKind = localFields.locationKind === "scheme" ? "scheme" : null;

  if (local.kind) source.recordType = local.kind;
  if (local.kind === "offer") source.transactionType = local.status === "for_rent" ? "rent" : "sale";
  if (local.kind === "request") source.transactionType = local.status === "rent" ? "rent_request" : "buy";
  if (local.category) source.category = local.category;

  if (propertyTypeIsExplicit(text)) {
    source.propertyType = schemaPropertyType(local.propertyType);
    if (localFields.customPropertyType) source.customPropertyType = localFields.customPropertyType;
  }

  const trustedFields = ["area", "areaMin", "areaMax", "streetWidth", "lengths", "planNo", "blockNo", "plotNo", "meterPrice", "frontages", "bedrooms", "bathrooms", "age", "floors", "builtUpArea", "basementFloors", "parkingPerBasement", "parkingTotal", "annualIncome", "offerCapacity"];
  const fieldMap: Record<string, string> = {
    area: "area", areaMin: "minimumArea", areaMax: "maximumArea", streetWidth: "streetWidth",
    lengths: "lengths", planNo: "planNumber", blockNo: "blockNumber", plotNo: "plotNumber",
    meterPrice: "pricePerMeter", frontages: "facades", bedrooms: "bedrooms", bathrooms: "bathrooms",
    age: "propertyAge", floors: "floors", builtUpArea: "builtUpArea", basementFloors: "basementFloors",
    parkingPerBasement: "parkingPerBasement", parkingTotal: "parkingTotal", annualIncome: "annualIncome",
    offerCapacity: "offerCapacity",
  };
  for (const key of trustedFields) {
    const value = localFields[key];
    if (value === undefined) continue;
    source[fieldMap[key] ?? key] = key === "frontages" && typeof value === "string"
      ? value.split(/[,،]/).map((item) => item.trim()).filter(Boolean)
      : value;
    if (key === "frontages" && typeof value === "string") source.facade = value;
  }

  if (local.priceAsk !== undefined && !local.priceAmbiguous) {
    if (local.kind === "request") source.maximumBudget = local.priceAsk;
    else source.price = local.priceAsk;
  }
  if (local.priceBid !== undefined && !local.priceAmbiguous) source.priceBid = local.priceBid;
  if (/البيع\s+فرق\s+السوم/.test(normalizedSource(text))) source.price = null;

  // The review notes must retain every line, even when Gemini provides a
  // shorter prose summary. This keeps unmodelled broker facts available.
  source.description = local.notes?.trim() || text.trim();
  if (localFields.offerCapacity) source.offerCapacity = localFields.offerCapacity;
  return source;
}
