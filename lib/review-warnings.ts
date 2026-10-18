import { auditMonetaryEvidence, type AmountEvidence } from "@/lib/price-evidence";

/**
 * Versioned review-warning contract shown to the broker before saving.
 * Model-supplied `missingFields` entries are mapped to a fixed Arabic allowlist;
 * anything unrecognised is dropped so no raw model text becomes a UI label.
 */

export const REVIEW_WARNINGS_VERSION = "2026-10-18.1";

export type ReviewFlag = { code: string; label: string };

export type ReviewInput = {
  recordType?: "offer" | "request";
  transactionType?: "sale" | "rent" | "buy" | "rent_request" | null;
  propertyType?: string | null;
  city?: string | null;
  districts?: string[];
  area?: number | null;
  builtUpArea?: number | null;
  streetWidth?: number | null;
  facades?: string[];
  price?: number | null;
  priceBid?: number | null;
  pricePerMeter?: number | null;
  maximumBudget?: number | null;
  annualIncome?: number | null;
  rentalOfferAmount?: number | null;
  priceType?: "net" | "negotiable" | "unknown" | null;
  bedrooms?: number | null;
  bathrooms?: number | null;
  floors?: number | null;
  propertyAge?: number | null;
  apartmentsCount?: number | null;
  planNumber?: string | null;
  plotNumber?: string | null;
  contactNumber?: string | null;
  offerCapacity?: string | null;
  advertisementNumber?: string | null;
  licenseNumber?: string | null;
  falLicenseNumber?: string | null;
  description?: string | null;
  missingFields?: string[];
};

type MissingFieldRule = { key: string; label: string; matches: RegExp; isEmpty: (data: ReviewInput) => boolean };

const empty = (value: unknown) => value === null || value === undefined || value === "" || (Array.isArray(value) && value.length === 0);

/** Match order matters: specific phrases come before generic ones. */
const MISSING_FIELD_RULES: MissingFieldRule[] = [
  { key: "builtUpArea", label: "مساحة البناء", matches: /^builtUpArea$|مساح[هة]\s*(?:ال)?(?:بناء|مبنى)|مسطح/i, isEmpty: (d) => empty(d.builtUpArea) },
  { key: "pricePerMeter", label: "سعر المتر", matches: /^(?:pricePerMeter|meterPrice)$|سعر\s*(?:ال)?متر|للمتر/i, isEmpty: (d) => empty(d.pricePerMeter) },
  { key: "priceUnit", label: "وحدة المبلغ (ريال/ألف/مليون)", matches: /^(?:priceUnit|priceScale|amountUnit|unit)$|وحد[هة]\s*(?:ال)?مبلغ|ألف أم|الف ام|وحدة السعر/i, isEmpty: () => true },
  { key: "priceType", label: "نوع السعر (حد/سوم)", matches: /^priceType$|نوع\s*(?:ال)?سعر|حد أو سوم|حد ام سوم/i, isEmpty: (d) => d.priceType === null || d.priceType === undefined || d.priceType === "unknown" },
  { key: "priceBid", label: "السوم", matches: /^(?:priceBid|bid|soum)$|سوم/i, isEmpty: (d) => empty(d.priceBid) },
  { key: "maximumBudget", label: "الميزانية", matches: /^(?:maximumBudget|budget)$|ميزاني/i, isEmpty: (d) => empty(d.maximumBudget) },
  { key: "annualIncome", label: "الدخل السنوي", matches: /^(?:annualIncome|income)$|دخل/i, isEmpty: (d) => empty(d.annualIncome) },
  { key: "price", label: "السعر", matches: /^(?:price|askingPrice|totalPrice)$|سعر|(?:^|\s)(?:ال)?حد(?:\s|$)/i, isEmpty: (d) => empty(d.price) },
  { key: "transactionType", label: "نوع الصفقة (بيع/إيجار)", matches: /^(?:transactionType|transaction)$|صفق|بيع أو إيجار|بيع او ايجار/i, isEmpty: (d) => empty(d.transactionType) },
  { key: "propertyType", label: "نوع العقار", matches: /^(?:propertyType|type)$|نوع\s*(?:ال)?عقار/i, isEmpty: (d) => empty(d.propertyType) },
  { key: "city", label: "المدينة", matches: /^city$|مدين/i, isEmpty: (d) => empty(d.city) },
  { key: "districts", label: "الحي", matches: /^(?:districts?|neighbou?rhood)$|(?:^|\s)(?:ال)?حي(?:\s|$)|أحياء|احياء/i, isEmpty: (d) => empty(d.districts) },
  { key: "planNumber", label: "رقم المخطط", matches: /^planNumber$|مخطط/i, isEmpty: (d) => empty(d.planNumber) },
  { key: "plotNumber", label: "رقم القطعة", matches: /^plotNumber$|قطع/i, isEmpty: (d) => empty(d.plotNumber) },
  { key: "area", label: "المساحة", matches: /^(?:area|landArea)$|مساح/i, isEmpty: (d) => empty(d.area) },
  { key: "streetWidth", label: "عرض الشارع", matches: /^streetWidth$|شارع/i, isEmpty: (d) => empty(d.streetWidth) },
  { key: "facades", label: "الواجهة", matches: /^facades?$|واجه/i, isEmpty: (d) => empty(d.facades) },
  { key: "bathrooms", label: "دورات المياه", matches: /^bathrooms$|حمام|دورات/i, isEmpty: (d) => empty(d.bathrooms) },
  { key: "bedrooms", label: "عدد الغرف", matches: /^(?:bedrooms|rooms)$|غرف/i, isEmpty: (d) => empty(d.bedrooms) },
  { key: "floors", label: "عدد الأدوار", matches: /^floors$|أدوار|ادوار|(?:^|\s)(?:ال)?دور(?:\s|$)/i, isEmpty: (d) => empty(d.floors) },
  { key: "propertyAge", label: "عمر العقار", matches: /^(?:propertyAge|age)$|عمر/i, isEmpty: (d) => empty(d.propertyAge) },
  { key: "apartmentsCount", label: "عدد الشقق", matches: /^apartmentsCount$|شقق/i, isEmpty: (d) => empty(d.apartmentsCount) },
  { key: "offerCapacity", label: "صفة العرض (مباشر/وسيط)", matches: /^offerCapacity$|صف[هة]\s*(?:ال)?عرض|علاق|مباشر|وسيط/i, isEmpty: (d) => empty(d.offerCapacity) },
  { key: "contactNumber", label: "رقم التواصل", matches: /^(?:contactNumber|phone|mobile)$|جوال|هاتف|تواصل|اتصال/i, isEmpty: (d) => empty(d.contactNumber) },
  { key: "advertisementNumber", label: "رقم الإعلان / الرخصة", matches: /^(?:advertisementNumber|licenseNumber|falLicenseNumber|license)$|إعلان|اعلان|رخص|ترخيص/i, isEmpty: (d) => empty(d.advertisementNumber) && empty(d.licenseNumber) && empty(d.falLicenseNumber) },
  { key: "description", label: "الملاحظات", matches: /^(?:description|notes)$|وصف|ملاحظ/i, isEmpty: (d) => empty(d.description) },
];

/** Display priority: decisions first, then money, then location, then details. */
const PRIORITY = [
  "transaction_unknown", "price_scale_ambiguous", "price_intent_unknown", "unpriced", "location_unknown", "land_area_missing",
  "missing:transactionType", "missing:propertyType", "missing:priceUnit", "missing:priceType", "missing:price", "missing:priceBid",
  "missing:pricePerMeter", "missing:maximumBudget", "missing:city", "missing:districts", "missing:planNumber", "missing:plotNumber",
  "missing:area", "missing:builtUpArea", "missing:streetWidth", "missing:facades", "missing:bedrooms", "missing:bathrooms",
  "missing:floors", "missing:propertyAge", "missing:apartmentsCount", "missing:annualIncome", "missing:offerCapacity",
  "missing:contactNumber", "missing:advertisementNumber", "missing:description", "amount_unverified",
];

export const MAX_REVIEW_FLAGS = 6;

function formatAmount(value: number) {
  return value.toLocaleString("en-US");
}

/** Maps one model-supplied missing-field entry to the allowlisted key, or null. */
export function canonicalMissingField(entry: string): string | null {
  const value = entry.trim();
  if (!value) return null;
  return MISSING_FIELD_RULES.find((rule) => rule.matches.test(value))?.key ?? null;
}

function missingFieldFlags(data: ReviewInput): ReviewFlag[] {
  const flags: ReviewFlag[] = [];
  for (const entry of data.missingFields ?? []) {
    const key = canonicalMissingField(entry);
    const rule = key ? MISSING_FIELD_RULES.find((candidate) => candidate.key === key) : undefined;
    // Only warn about fields that are actually empty in the final data.
    if (!rule || !rule.isEmpty(data)) continue;
    flags.push({ code: `missing:${rule.key}`, label: `غير مذكور: ${rule.label}` });
  }
  return flags;
}

const TOTAL_FIELDS = new Set<AmountEvidence["field"]>(["price", "priceBid", "maximumBudget"]);

function scaleFlags(evidence: AmountEvidence[]): ReviewFlag[] {
  const flags: ReviewFlag[] = [];
  for (const item of evidence) {
    if (!TOTAL_FIELDS.has(item.field)) continue;
    if (item.status === "scaled_bare_number") {
      flags.push({ code: "price_scale_ambiguous", label: `ورد المبلغ «${item.sourceToken}» بلا وحدة وفُسِّر ${formatAmount(item.value)} ر.س؛ أكّد الوحدة قبل الحفظ` });
    } else if (item.status === "bare_small_number") {
      flags.push({ code: "price_scale_ambiguous", label: `ورد المبلغ «${item.sourceToken}» بلا وحدة؛ أكّد هل المقصود ${formatAmount(item.value)} أم ${formatAmount(item.value * 1_000)} ر.س` });
    } else if (item.status === "unverified") {
      // Spelled-out or reformatted amounts: not wrong, but worth a glance.
      flags.push({ code: "amount_unverified", label: `المبلغ ${formatAmount(item.value)} ر.س لم يُعثر عليه حرفياً في النص؛ تأكد منه` });
    }
  }
  return flags;
}

function semanticFlags(data: ReviewInput, text: string, evidence: AmountEvidence[]): ReviewFlag[] {
  const flags: ReviewFlag[] = [];
  const isOffer = data.recordType !== "request";
  const anyPrice = !empty(data.price) || !empty(data.priceBid) || !empty(data.pricePerMeter) || !empty(data.maximumBudget);

  if (empty(data.transactionType)) {
    const assumed = isOffer ? "للبيع" : "شراء";
    flags.push({ code: "transaction_unknown", label: `لم يُحدَّد نوع الصفقة في النص؛ اختير «${assumed}» مبدئياً فراجعه` });
  }
  flags.push(...scaleFlags(evidence));
  if (data.priceType === "unknown" && anyPrice && !flags.some((flag) => flag.code === "price_scale_ambiguous")) {
    flags.push({ code: "price_intent_unknown", label: "السعر غير محسوم (حد أم سوم)؛ راجعه" });
  }
  if (isOffer && !anyPrice && /عل[ىي]\s*السوم/.test(text)) {
    flags.push({ code: "unpriced", label: "بلا سعر معلن: الإعلان على السوم" });
  }
  if (empty(data.city) && empty(data.districts)) {
    flags.push({ code: "location_unknown", label: "لم يُذكر موقع واضح (مدينة أو حي)" });
  }
  if (!empty(data.builtUpArea) && empty(data.area) && (data.propertyType === "villa" || data.propertyType === "building")) {
    flags.push({ code: "land_area_missing", label: "مساحة الأرض غير مذكورة؛ ذُكرت مساحة البناء فقط" });
  }
  return flags;
}

function orderAndDedupe(flags: ReviewFlag[]): ReviewFlag[] {
  const seen = new Set<string>();
  const unique = flags.filter((flag) => (seen.has(flag.code) ? false : (seen.add(flag.code), true)));
  const rank = (code: string) => {
    const index = PRIORITY.indexOf(code);
    return index === -1 ? PRIORITY.length : index;
  };
  return unique.sort((a, b) => rank(a.code) - rank(b.code)).slice(0, MAX_REVIEW_FLAGS);
}

/** Stable, Arabic, allowlisted review warnings derived from the final extraction and the source text. */
export function reviewWarnings(data: ReviewInput, text: string): ReviewFlag[] {
  const evidence = auditMonetaryEvidence(data, text);
  return orderAndDedupe([...semanticFlags(data, text, evidence), ...missingFieldFlags(data)]);
}

/** Drops warnings that later enrichment or editing has resolved (map pin, manual edits). */
export function reconcileReviewFlags(flags: ReviewFlag[], draft: { city?: string; district?: string; status?: string }): ReviewFlag[] {
  const hasCity = Boolean(draft.city?.trim());
  const hasDistrict = Boolean(draft.district?.trim());
  return flags.filter((flag) => {
    if (flag.code === "missing:city") return !hasCity;
    if (flag.code === "missing:districts") return !hasDistrict;
    if (flag.code === "location_unknown") return !hasCity && !hasDistrict;
    return true;
  });
}
