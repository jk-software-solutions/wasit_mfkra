import { hasUnlabeledNotereSharePrice, hasUnpricedPriceStatus, isNotereShareText, normalizeArabic, parseListingText, type ParsedListing } from "@/ui/lib/parser";

const explicitPropertyPattern = /(?:^|[^\u0600-\u06FF])(?:ارض|الارض|قطعه|القطعه|فيلا|الفيلا|فله|الفله|فلتين|فيلتين|فيلاين|فلل|شقه|الشقه|شقتين|شقق|عماره|العماره|عمارتين|عمائر|دور|الدور|دورين|ادوار|طابق|طوابق|بلك|البلك|مستودع|المستودع|استراحه|الاستراحه|شاليه|مكتب|المكتب|مكتبي|محل|المحل|مزرعه|المزرعه|مزرعتين|مزارع|برج|البرج|برجين|ابراج)(?=$|[^\u0600-\u06FF])/;
const landStructurePattern = /(?:مخطط|رقم\s*المخطط|رقم\s*القطع[ههة]|الاطوال|الأطوال|الاضلاع|الأضلاع)/;
const explicitBuildingSubjectPattern = /(?:^|\n)\s*(?:للبيع\s+)?(?:عماره|العماره)\b|(?:للبيع|للايجار|للإيجار|عرض|عماره|العماره)\s+(?:عماره|العماره)|(?:عماره|العماره)\s+(?:مكونه|تتكون|فيها|بها|تضم|مساح)/;

export function schemaPropertyType(value: string) {
  const map: Record<string, string> = {
    land: "land", villa: "villa", apartment: "apartment", building: "building", block: "block",
    warehouse: "warehouse", rest_house: "rest_house", office: "office", shop: "shop", farm: "farm", tower: "tower", floor: "floor", other: "other",
  };
  return map[value] ?? "other";
}

function normalizedSource(text: string) {
  return normalizeArabic(text).replace(/\s+/g, " ").trim();
}

function formatAmount(value: number) {
  return value.toLocaleString("en-US");
}

function isUsableAiDescription(value: unknown, text: string): value is string {
  if (typeof value !== "string") return false;
  const description = value.trim();
  if (description.length < 24 || description.length > 1_200) return false;
  if (/https?:\/\/|(?:\+?966|05)\d[\d\s-]{7,}/i.test(description)) return false;

  const source = normalizedSource(text);
  const normalizedDescription = normalizedSource(description);
  return !source.includes(normalizedDescription);
}

function polishAiDescription(value: string) {
  return value
    .trim()
    // Correct a frequent colloquial-model typo without changing any property fact.
    .replace(/برض(?=\s+\d)/g, "بعرض")
    .replace(/\s+/g, " ");
}

/** A clear fallback note when an AI provider is temporarily unavailable. */
export function formatProfessionalDescription(text: string, parsed: ParsedListing = parseListingText(text)) {
  const fields = parsed.fields;
  const typeLabels: Record<string, string> = {
    land: "أرض", villa: "فيلا", apartment: "شقة", building: "عمارة", block: "بلك",
    warehouse: "مستودع", rest_house: "استراحة", office: "مكتب", shop: "محل", farm: "مزرعة", tower: "برج", floor: "دور",
  };
  const type = typeLabels[parsed.propertyType] || "عقار";
  const status = parsed.kind === "request" ? (parsed.status === "rent" ? "مطلوب للاستئجار" : "مطلوب للشراء") : (parsed.status === "for_rent" ? "للإيجار" : "للبيع");
  const locality = [parsed.district && `حي ${parsed.district}`, parsed.city && `مدينة ${parsed.city}`].filter(Boolean).join("، ");
  const sentences: string[] = [`${type} ${status}${locality ? ` في ${locality}` : ""}.`];

  if (typeof fields.area === "number") sentences.push(`المساحة ${formatAmount(fields.area)} م².`);
  if (typeof fields.plotNo === "string") sentences.push(`رقم القطعة ${fields.plotNo}.`);
  if (typeof fields.planNo === "string") sentences.push(`رقم المخطط ${fields.planNo}.`);
  if (typeof fields.streetWidth === "number") {
    sentences.push(/على\s+شارعين/.test(normalizedSource(text)) ? `تقع على شارعين بعرض ${formatAmount(fields.streetWidth)} م.` : `عرض الشارع ${formatAmount(fields.streetWidth)} م.`);
  }
  if (parsed.priceAsk !== undefined) sentences.push(`السعر المطلوب ${formatAmount(parsed.priceAsk)} ر.س.`);
  if (parsed.priceBid !== undefined) sentences.push(`السوم ${formatAmount(parsed.priceBid)} ر.س.`);
  if (typeof fields.meterPrice === "number") sentences.push(`سعر المتر ${formatAmount(fields.meterPrice)} ر.س.`);
  if (typeof fields.annualIncome === "number") sentences.push(`الدخل السنوي ${formatAmount(fields.annualIncome)} ر.س.`);
  if (typeof fields.advertisementNo === "string") sentences.push(`رقم العرض ${fields.advertisementNo}.`);
  if (typeof fields.offerCapacity === "string") sentences.push(`${fields.offerCapacity}.`);
  if (/https?:\/\//i.test(text)) sentences.push("الموقع مرفق للمراجعة.");

  return [...new Set(sentences)].join(" ");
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

function isBlank(value: unknown) {
  return value === null || value === undefined || value === "" || (Array.isArray(value) && value.length === 0);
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
    age: "propertyAge", apartmentsCount: "apartmentsCount", floors: "floors", builtUpArea: "builtUpArea", basementFloors: "basementFloors",
    parkingPerBasement: "parkingPerBasement", parkingTotal: "parkingTotal", annualIncome: "annualIncome",
    offerCapacity: "offerCapacity", advertisementNo: "advertisementNumber",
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
  const sharedPlatformMessage = isNotereShareText(text);
  const ambiguousSharedPrice = hasUnlabeledNotereSharePrice(text);
  const unpricedStatus = hasUnpricedPriceStatus(text);

  if (isBlank(source.contactNumber) && local.contactNumber) source.contactNumber = local.contactNumber;

  // Gemini owns the semantic decision. We only reject locations it invented
  // and fill a blank field from explicit text, preventing municipality drift.
  source.city = sourceMentions(source.city, text) ? source.city.trim() : local.city || null;
  const aiDistricts = modelLocationValues(source.districts, text);
  source.districts = aiDistricts.length ? aiDistricts : local.district ? [local.district] : [];
  if (source.locationKind !== "scheme") source.locationKind = localFields.locationKind === "scheme" ? "scheme" : null;

  if (isBlank(source.category) && local.category) source.category = local.category;

  if (propertyTypeIsExplicit(text) && (isBlank(source.propertyType) || source.propertyType === "other")) {
    source.propertyType = schemaPropertyType(local.propertyType);
  }
  // This is a structural fact, not a competing interpretation: a building
  // containing apartments is still advertised as a building.
  if (explicitBuildingSubjectPattern.test(normalizedSource(text))) {
    source.propertyType = "building";
    if (isBlank(source.category)) source.category = "residential";
  }
  if (isBlank(source.customPropertyType) && localFields.customPropertyType) source.customPropertyType = localFields.customPropertyType;

  const trustedFields = ["area", "areaMin", "areaMax", "streetWidth", "lengths", "planNo", "blockNo", "plotNo", "meterPrice", "frontages", "bedrooms", "bathrooms", "age", "apartmentsCount", "floors", "builtUpArea", "basementFloors", "parkingPerBasement", "parkingTotal", "annualIncome", "offerCapacity", "advertisementNo"];
  const fieldMap: Record<string, string> = {
    area: "area", areaMin: "minimumArea", areaMax: "maximumArea", streetWidth: "streetWidth",
    lengths: "lengths", planNo: "planNumber", blockNo: "blockNumber", plotNo: "plotNumber",
    meterPrice: "pricePerMeter", frontages: "facades", bedrooms: "bedrooms", bathrooms: "bathrooms",
    age: "propertyAge", apartmentsCount: "apartmentsCount", floors: "floors", builtUpArea: "builtUpArea", basementFloors: "basementFloors",
    parkingPerBasement: "parkingPerBasement", parkingTotal: "parkingTotal", annualIncome: "annualIncome",
    offerCapacity: "offerCapacity", advertisementNo: "advertisementNumber",
  };
  for (const key of trustedFields) {
    const value = localFields[key];
    if (value === undefined) continue;
    const target = fieldMap[key] ?? key;
    if (!isBlank(source[target])) continue;
    source[target] = key === "frontages" && typeof value === "string"
      ? value.split(/[,،]/).map((item) => item.trim()).filter(Boolean)
      : value;
    if (key === "frontages" && typeof value === "string" && isBlank(source.facade)) source.facade = value;
  }

  if (local.priceAsk !== undefined && !local.priceAmbiguous) {
    if (local.kind === "request" && isBlank(source.maximumBudget)) source.maximumBudget = local.priceAsk;
    else if (local.kind === "offer" && isBlank(source.price)) source.price = local.priceAsk;
  }
  if (local.priceBid !== undefined && !local.priceAmbiguous && isBlank(source.priceBid)) source.priceBid = local.priceBid;
  if (/البيع\s+فرق\s+السوم/.test(normalizedSource(text))) source.price = null;

  if (ambiguousSharedPrice || unpricedStatus) {
    // Do not turn the display amount from a re-shared card into a price or rate.
    source.price = null;
    source.priceBid = null;
    source.pricePerMeter = null;
    source.priceType = "unknown";
  }

  if (local.contactName) {
    if (local.kind === "offer" && isBlank(source.ownerName)) source.ownerName = local.contactName;
    else if (local.kind === "request" && isBlank(source.clientName)) source.clientName = local.contactName;
  }

  // Let AI compose a different, polished note for each listing. The local
  // summary is only a safe fallback for unavailable AI or copied raw text.
  source.description = !sharedPlatformMessage && isUsableAiDescription(source.description, text)
    ? polishAiDescription(source.description)
    : formatProfessionalDescription(text, local);
  if (sharedPlatformMessage) {
    // The sender shown in a card is the broker, not necessarily the owner/client.
    source.ownerName = null;
    source.clientName = null;
    source.contactNumber = null;
  }
  // The editor uses a fixed set of relationship choices. When the original
  // ad states one, normalize Gemini's wording to that exact selectable value.
  if (localFields.offerCapacity) source.offerCapacity = localFields.offerCapacity;
  return source;
}
