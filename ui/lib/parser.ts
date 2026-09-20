import type { ListingKind, PriceMode, PropertyCategory, PropertyType } from '@/ui/types';

export interface ParsedListing {
  kind: ListingKind;
  propertyType: PropertyType;
  category?: PropertyCategory;
  status: string;
  district: string;
  city: string;
  priceBid?: number;
  priceAsk?: number;
  priceMode: PriceMode;
  /** true when no سوم/حد keyword found — classified as حد by default, user can toggle */
  priceAmbiguous: boolean;
  fields: Record<string, string | number | boolean | undefined>;
  contactNumber?: string;
  contactName?: string;
  notes?: string;
  confidence: string[]; // human-readable list of what was detected
}

/** Convert Arabic-Indic digits + normalize separators/letters */
export function normalizeArabic(text: string): string {
  return text
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ـ/g, '')
    .replace(/[‌‏‎]/g, ' ')
    .replace(/٬/g, ',')
    .replace(/٫/g, '.')
    .replace(/،/g, ',');
}

function numericTokenValue(token: string): number | undefined {
  const compact = token.replace(/[,\s]/g, '').trim();
  if (!compact) return undefined;
  const separators = compact.match(/[.,]/g) ?? [];
  const decimalLike = separators.length === 1 && !/[.,]\d{3}$/.test(compact);
  const numeric = decimalLike ? compact.replace(',', '.') : compact.replace(/[.,]/g, '');
  if (!/^\d+(?:\.\d+)?$/.test(numeric)) return undefined;
  const n = Number(numeric);
  return Number.isFinite(n) ? n : undefined;
}

/** Parse a numeric token with an optional immediately-adjacent multiplier */
function toAmount(token: string, mult?: string): number | undefined {
  const n = numericTokenValue(token);
  if (n === undefined) return undefined;
  // Brokers sometimes append "مليون" after an already-complete amount such
  // as "1,925,000 مليون ريال". Never multiply a full grouped number again.
  if (mult && /مليون|ملايين/.test(mult)) return Math.round(n >= 1_000 ? n : n * 1_000_000);
  if (mult && /الف|ألف/.test(mult)) return Math.round(n >= 1000 ? n : n * 1_000);
  return Math.round(n);
}

type ReadAmount = { value: number; length: number };

/** Reads broker shorthand such as "مليون و150 ألف" without treating 150 as the full price. */
function readMoneyAmount(value: string): ReadAmount | undefined {
  const million = value.match(/^\s*(?:[/:：=-]\s*)*(?:(\d[\d,.]*)\s*)?(مليون|ملايين)(?:\s*(?:و\s*)?(\d[\d,.]*)(?:\s*(?:الف|ألف))?)?/);
  if (million) {
    const millions = toAmount(million[1] || '1', million[2]);
    if (millions === undefined) return undefined;
    const thousands = million[3] ? toAmount(million[3], 'ألف') ?? 0 : 0;
    return { value: millions + thousands, length: million[0].length };
  }

  const ordinary = value.match(/^\s*(?:[/:：=-]\s*)*(\d[\d,.]*)(?:\s*(مليون|ملايين|الف|ألف))?/);
  if (!ordinary) return undefined;
  const amount = toAmount(ordinary[1], ordinary[2]);
  return amount === undefined ? undefined : { value: amount, length: ordinary[0].length };
}

/** Finds the first non-per-meter monetary amount after one of the supplied labels. */
function labeledMoneyAmount(text: string, label: RegExp): number | undefined {
  const matcher = new RegExp(label.source, label.flags.includes('g') ? label.flags : `${label.flags}g`);
  let match: RegExpExecArray | null;
  while ((match = matcher.exec(text))) {
    const rest = text.slice((match.index ?? 0) + match[0].length);
    const amount = readMoneyAmount(rest);
    if (!amount) continue;
    const trailing = rest.slice(amount.length);
    if (/^\s*(?:ر\.?\s*س|ريال)?\s*(?:ل(?:ل)?(?:متر|م2|م²)|\/\s*(?:متر|م2|م²))/.test(trailing)) continue;
    return amount.value;
  }
  return undefined;
}

/**
 * Saudi broker messages often abbreviate a total as "السوم / 500".
 * A three-digit total after a total-price label is conventionally thousands,
 * while a value explicitly marked per-meter must stay as-is.
 */
function labeledPropertyPrice(text: string, label: RegExp): number | undefined {
  const matcher = new RegExp(label.source, label.flags.includes('g') ? label.flags : `${label.flags}g`);
  let match: RegExpExecArray | null;
  while ((match = matcher.exec(text))) {
    const rest = text.slice((match.index ?? 0) + match[0].length);
    const amount = readMoneyAmount(rest);
    if (!amount) continue;
    const trailing = rest.slice(amount.length);
    if (/^\s*(?:ر\.?\s*س|ريال)?\s*(?:ل(?:ل)?(?:متر|م2|م²)|\/\s*(?:متر|م2|م²))/.test(trailing)) continue;

    const written = rest.slice(0, amount.length);
    if (amount.value >= 100 && amount.value <= 999 && !/(?:مليون|ملايين|الف|ألف|ر\.?\s*س|ريال)/.test(written)) {
      return amount.value * 1_000;
    }
    return amount.value;
  }
  return undefined;
}

function toMeasurement(token: string): number | undefined {
  const n = numericTokenValue(token);
  return n === undefined ? undefined : Math.round(n * 100) / 100;
}

function extractSaudiPhone(text: string): string | undefined {
  const match = text.match(/(?:\+?966|00966)?\s*(?:05|5)\s*[0-9٠-٩۰-۹](?:[\s-]*[0-9٠-٩۰-۹]){7,8}/);
  if (!match) return undefined;
  const digits = normalizeArabic(match[0]).replace(/\D/g, '');
  if (digits.startsWith('9665')) return digits;
  if (digits.startsWith('05')) return `966${digits.slice(1)}`;
  if (digits.startsWith('5') && digits.length === 9) return `966${digits}`;
  return undefined;
}

function isPhoneLike(value: number | undefined, phone?: string): boolean {
  if (value === undefined) return false;
  const digits = String(Math.trunc(value));
  const phoneDigits = phone?.replace(/\D/g, '');
  return digits === phoneDigits || /^9665\d{8}$/.test(digits) || /^05\d{8}$/.test(digits) || /^5\d{8}$/.test(digits);
}

function followsPerMeterUnit(text: string, match: RegExpMatchArray): boolean {
  const index = match.index ?? 0;
  const trailing = text.slice(index + match[0].length, index + match[0].length + 40);
  return /^\s*(?:ر\.?\s*س|ريال)?\s*(?:ل(?:ل)?(?:متر|م2|م²)|\/\s*(?:متر|م2|م²))/.test(trailing);
}

function isInsideUrl(text: string, match: RegExpMatchArray): boolean {
  const index = match.index ?? 0;
  return /https?:\/\/\S*$/i.test(text.slice(Math.max(0, index - 160), index));
}

/** A platform share is a summary, not a broker's original source message. */
export function isNotereShareText(text: string) {
  return /https?:\/\/(?:www\.)?notere\.net\/s\//i.test(text)
    && /(?:التفاصيل(?:\s+والصورة)?|الوسيط\s*[:：]|رخصة\s+فال)/.test(normalizeArabic(text));
}

/**
 * A standalone currency line in a shared card is a display value. It may be
 * a derived rate, so it must never become the listing's asking price.
 */
export function hasUnlabeledNotereSharePrice(text: string) {
  if (!isNotereShareText(text)) return false;
  const normalized = normalizeArabic(text);
  const hasStandaloneAmount = normalized.split(/\r?\n/).some((line) =>
    /^(?:\s*[💰]\s*)?\d[\d,.]*\s*(?:ر\.?\s*س|ريال)\s*$/.test(line.trim()),
  );
  const hasLabeledAmount = /(?:السوم|سعر\s*(?:البيع|الحد|المتر)?|الحد|الصافي|مطلوب)\s*(?:[:：/\-—–]\s*)?\d/.test(normalized);
  return hasStandaloneAmount && !hasLabeledAmount;
}

/** "السعر: على السوم" discloses a status, not a numeric price. */
export function hasUnpricedPriceStatus(text: string) {
  const normalized = normalizeArabic(text).replace(/\s+/g, ' ');
  if (!/(?:السعر\s*[:：-]?\s*)?على\s+السوم(?:\s|$)/.test(normalized)) return false;
  return !/(?:السعر|السوم)\s*(?:[:：/\-—–]\s*)?\d/.test(normalized);
}

/** word-exact matching (normalized) — avoids «العارض» matching «أرض» */
const TYPE_KEYWORDS: Array<{ type: PropertyType; words: string[] }> = [
  { type: 'villa', words: ['فيلا', 'الفيلا', 'فله', 'الفله', 'فلتين', 'فيلتين', 'فيلاين', 'فلل', 'دبلكس'] },
  { type: 'apartment', words: ['شقه', 'الشقه', 'شقتين', 'شقق'] },
  { type: 'building', words: ['عماره', 'العماره', 'عمارتين', 'عمائر'] },
  { type: 'floor', words: ['دور', 'الدور', 'دورين', 'ادوار', 'طابق', 'طوابق'] },
  { type: 'block', words: ['بلك', 'البلك'] },
  { type: 'warehouse', words: ['مستودع', 'المستودع', 'مستودعات'] },
  { type: 'rest_house', words: ['استراحه', 'الاستراحه', 'شاليه'] },
  { type: 'office', words: ['مكتب', 'المكتب', 'مكتبي'] },
  { type: 'shop', words: ['محل', 'المحل', 'محلات'] },
  { type: 'farm', words: ['مزرعه', 'المزرعه', 'مزرعتين', 'مزارع', 'حقل'] },
  { type: 'tower', words: ['برج', 'البرج', 'برجين', 'ابراج'] },
  { type: 'land', words: ['ارض', 'الارض', 'قطعه', 'القطعه'] },
];

export function parseListingText(raw: string): ParsedListing {
  const text = normalizeArabic(raw);
  const flat = text.replace(/\s+/g, ' ');
  const hasAmbiguousSharedPrice = hasUnlabeledNotereSharePrice(raw);
  const hasUnpricedStatus = hasUnpricedPriceStatus(raw);
  const confidence: string[] = [];
  const fields: Record<string, string | number | boolean | undefined> = {};
  const contactNumber = extractSaudiPhone(flat);

  // ---- kind & status ----
  // "مطلوب مليون" is commonly the seller's asking price. Treat an explicit
  // sale/rent offer in a detailed ad as authoritative over that price wording.
  const hasOfferIntent = /(?:للبيع|البيع\s+(?:كل|ب|مع|شامل|غير\s+شامل)|للايجار|للإيجار|تاجير|تأجير)/.test(flat);
  const hasRequestIntent = /(?:مطلوب\s+(?:شراء|استئجار|ايجار|إيجار|فيلا|شقه|شقة|ارض|أرض|دور|عماره|عمارة)|ابحث|ابغي|أبحث|محتاج|زبون\s+(?:يبي|يدور)|عميل\s+(?:يبي|يدور)|يبي|يدور|نبحث\s+عن)/.test(flat);
  const isRequest = hasRequestIntent && !hasOfferIntent;
  const kind: ListingKind = isRequest ? 'request' : 'offer';
  let status: string;
  if (isRequest) {
    status = /استئجار|استاجر|ايجار|إيجار|للايجار/.test(flat) ? 'rent' : 'buy';
    confidence.push(`طلب ${status === 'rent' ? 'استئجار' : 'شراء'}`);
  } else {
    status = /للايجار|للإيجار|ايجار|إيجار|تاجيل|للتأجير/.test(flat) ? 'for_rent' : 'for_sale';
    confidence.push(status === 'for_rent' ? 'عرض للإيجار' : 'عرض للبيع');
  }

  // ---- property type (word-exact, priority order) ----
  const wordSet = new Set(flat.split(/\s+/));
  let propertyType: PropertyType = 'land';
  if (/مبن[ىي]\s+مكتبي/.test(flat)) {
    propertyType = 'office';
    fields.customPropertyType = 'مبنى مكتبي';
  } else {
    const firstMention = TYPE_KEYWORDS
      .flatMap(({ type, words }) => words.filter((word) => wordSet.has(word)).map((word) => ({ type, index: flat.search(new RegExp(`(?:^|\\s)${word}(?=\\s|$)`)) })))
      .filter((candidate) => candidate.index >= 0)
      .sort((a, b) => a.index - b.index)[0];
    if (firstMention) propertyType = firstMention.type;
  }
  // A building ad naturally mentions its apartments.  Those units must not
  // turn the advertised building into an apartment merely because "شقة" was
  // written first in a detail line.
  const buildingIsSubject = /(?:للبيع|للايجار|للإيجار|عرض|عماره|العماره)\s+(?:عماره|العماره)|(?:عماره|العماره)\s+(?:مكونه|تتكون|فيها|بها|تضم|مساح)/.test(flat);
  if (buildingIsSubject && /(?:عماره|العماره|عمائر)/.test(flat)) propertyType = 'building';
  if (propertyType === 'block' && /رقم\s*المخطط|رقم\s*القطع[ههة]|المخطط\s+حي|مساح|شارع/.test(flat)) {
    propertyType = 'land';
  }
  confidence.push('تم التعرف على نوع العقار');
  const category: PropertyCategory | undefined = /تجاري/.test(flat)
    ? 'commercial'
    : /صناعي/.test(flat)
      ? 'industrial'
      : /زراعي/.test(flat)
        ? 'agricultural'
        : /سكني/.test(flat) || ['villa', 'apartment', 'building', 'floor'].includes(propertyType)
          ? 'residential'
          : undefined;
  const offerCapacityMatch = flat.match(/(العرض\s+للمشتري|مباشر(?:ه)?\s+مع\s+المالك|مع\s+المالك\s+مباشر(?:ه)?|مع\s+الوكيل|مع\s+المباشر|مع\s+وسيط|للمشتري|صفه\s+العرض\s*[:：-]?\s*(?:مباشر|مع\s+المالك|مع\s+الوكيل|مع\s+المباشر)|مباشر)/);
  if (offerCapacityMatch) {
    const value = offerCapacityMatch[1];
    fields.offerCapacity = /العرض\s+للمشتري|للمشتري/.test(value)
      ? 'العرض للمشتري'
      : /مع\s+المالك/.test(value)
        ? 'مع المالك'
        : /مع\s+الوكيل/.test(value)
          ? 'مع الوكيل'
          : /مع\s+المباشر/.test(value)
            ? 'مع المباشر'
            : 'مباشر';
  }

  // ---- district / scheme: حي X or مخطط X ----
  let district = '';
  const districtMatch = text.match(/(?:^|[\n—–-]\s*)حي\s+([^\n]+)/) || flat.match(/حي\s+([^\s,،.؟!]+(?:\s+[^\s,،.؟!]+)?)/);
  if (districtMatch) {
    district = districtMatch[1]
      .split(/(?:[—–-]|━━━━━━━━|[📐💰📝📞🪪🔗]|https?:\/\/)/)[0]
      .trim()
      .replace(/^[\s,.-]+|[\s,.-]+$/g, '');
    // stop at first known keyword boundary
    const stopWords = ['مساحه', 'مساحة', 'مساحتها', 'مساحته', 'شارع', 'سوم', 'حد', 'متر', 'الموقع', 'عمر', 'عمرها', 'مكونه', 'تتكون', 'على', 'في', 'موقع', 'الصافي', 'وصلت', 'درج', 'نظام', 'دخل', 'دخلها', 'قريب', 'تشطيب', 'تواصل', 'للتواصل', 'واتساب', 'السوم', 'سيمت', 'بئر', 'بير', 'كهرب', 'كهرباء', 'عدد', 'مطلوب', 'السعر', 'شمال', 'جنوب', 'شرق', 'غرب', 'طريق', 'بمدينه', 'بالمدينه', 'مدينة', 'مدينه', 'بالرياض', 'مجمع', 'كمباوند', 'شقه', 'شقة', 'شقق', 'فيلا', 'دور'];
    for (const sw of stopWords) {
      const idx = district.indexOf(' ' + sw);
      if (idx > 0) district = district.slice(0, idx);
    }
    if (stopWords.includes(district)) district = '';
    if (district) {
      confidence.push(`الحي: ${district}`);
    }
  }

  // A named scheme is a meaningful locality even when the broker did not write "حي".
  // Read it from the original text and stop before structural labels on the same line.
  if (!district) {
    const inlineScheme = flat.match(/مخطط\s+(?:حي\s+)?([\u0621-\u064A]+)\s*([0-9]{2,})?/);
    const schemeLine = text.match(/(?:^|\n)\s*مخطط\s+(?:حي\s+)?([^\n]+)/)?.[1] ?? inlineScheme?.[1];
    if (schemeLine) {
      const stopWords = new Set(['رقم', 'مساحه', 'مساحة', 'شارع', 'سوم', 'بيع', 'حد', 'السعر', 'الموقع', 'الاطوال', 'الأطوال']);
      const words = schemeLine.trim().split(/\s+/);
      const kept: string[] = [];
      for (const word of words) {
        if (stopWords.has(word)) break;
        kept.push(word);
      }
      const scheme = kept.join(' ').replace(/^[\s,،.:-]+|[\s,،.:-]+$/g, '');
      if (scheme && !/^\d/.test(scheme)) {
        district = scheme;
        fields.locationKind = 'scheme';
        if (inlineScheme?.[2]) fields.planNo = inlineScheme[2];
        confidence.push(`المخطط: ${district}`);
      }
    }
  }

  const districtsLine = text.match(/الاحياء(?:\s+المستهدفه)?\s*[:：]?\s*([^\n]+)/);
  const listedDistricts = districtsLine?.[1]
    ?.split(/[•|،,؛]/)
    .map((item) => item.replace(/^[\s*-]+/, '').trim())
    .filter((item) => item && !/^يفضل|^يفضّل/.test(item)) ?? [];
  if (listedDistricts.length) {
    fields.preferredDistricts = listedDistricts.join('، ');
    if (!district) district = listedDistricts[0];
  }

  // ---- city (common Saudi cities) ----
  let city = '';
  const cities = ['الرياض', 'جده', 'مكه', 'المدينه', 'الدمام', 'الخبر', 'الخرج', 'بريده', 'تبوك', 'ابها', 'الطايف', 'حايل'];
  for (const c of cities) {
    if (flat.includes(c)) {
      city = c === 'جده' ? 'جدة' : c === 'مكه' ? 'مكة' : c;
      break;
    }
  }

  // A broker often names a town/locality without its parent region, e.g. "أرض في ملهم".
  // Keep that explicit locality as the city value instead of falling back to the profile city.
  if (!city) {
    const localityMatch = flat.match(/(?:للبيع|للايجار|للإيجار|مطلوب|عرض|طلب)\s+(?:[^\s,،.؟!]+\s+){0,4}(?:في|بمدينة|مدينة)\s+([^\s,،.؟!]+)/);
    const locality = localityMatch?.[1]?.trim();
    if (locality && !/^(?:حي|منطقه|منطقة|قلب|الموقع|الشارع|شارع|طريق)$/.test(locality)) {
      city = locality;
      confidence.push(`المدينة/البلدة: ${city}`);
    }
  }

  // ---- area ----
  const areaMatch =
    flat.match(/مساح[هت][^0-9]{0,24}(\d[\d,.]*)/) ||
    flat.match(/(\d[\d,.]*)\s*متر(?:\s*مربع)?/) ||
    flat.match(/(\d[\d,.]*)\s*م\b/);
  if (areaMatch) {
    const v = toMeasurement(areaMatch[1]);
    if (v && v < 10_000_000) {
      if (isRequest && /فأكثر|فاكثر|او\s+اكثر|أو\s+أكثر|على\s+الأقل/.test(flat)) fields.areaMin = v;
      else fields.area = v;
      confidence.push(`المساحة: ${v.toLocaleString('en-US')} م²`);
    }
  }
  const areaRange = flat.match(/مساح[هه]\s*(?:من)?\s*(\d[\d,.]*)\s*(?:الى|إلى|-)\s*(\d[\d,.]*)/);
  if (isRequest && areaRange) {
    fields.areaMin = toMeasurement(areaRange[1]);
    fields.areaMax = toMeasurement(areaRange[2]);
    delete fields.area;
  }

  // ---- street width ----
  const dualStreetMatch = flat.match(/على\s+شارع(?:ين)?\s*(\d{1,3})\s*[,x×]\s*(\d{1,3})\s*(?:م|متر)/);
  const streetMatch = dualStreetMatch ||
    flat.match(/(?:شارع\s*(?:عرض\s*)?|عرض\s*الشارع\s*)(?:(?:شمالي(?:ه|ة)?|جنوبي(?:ه|ة)?|شرقي(?:ه|ة)?|غربي(?:ه|ة)?|ركني(?:ه|ة)?)\s*)*(\d{1,3})(?:\s*(?:م|متر))?/) ||
    flat.match(/(?:شارع|عرض\s*الشارع)[^0-9]{0,24}(\d{1,3})\s*(?:م|متر)(?:\s|$)/);
  if (streetMatch) {
    fields.streetWidth = parseInt(streetMatch[1], 10);
    confidence.push(dualStreetMatch ? `عرض الشوارع: ${dualStreetMatch[1]}م و${dualStreetMatch[2]}م` : `عرض الشارع: ${streetMatch[1]}م`);
  }

  // ---- age ----
  const ageMatch = flat.match(/عمر(?:ها|ه)?\s*(?:العقار\s*)?(\d{1,3})/) || flat.match(/العمر\s*(\d{1,3})/);
  if (ageMatch) fields[isRequest && /لا\s*(?:يتجاوز|يزيد)/.test(flat) ? 'maxAge' : 'age'] = parseInt(ageMatch[1], 10);

  const bedroomsMatch = flat.match(/(\d{1,2})\s*(?:غرف(?:ه|ة)?(?:\s+نوم)?|غرف\s+نوم)/);
  if (bedroomsMatch) fields.bedrooms = parseInt(bedroomsMatch[1], 10);
  const bathroomsMatch = flat.match(/(\d{1,2})\s*(?:حمام(?:ات)?|دورات?\s+مياه)/);
  if (bathroomsMatch) fields.bathrooms = parseInt(bathroomsMatch[1], 10);

  const directions = [
    [/شمالي(?:ه|ة)?/, 'شمالية'],
    [/جنوبي(?:ه|ة)?/, 'جنوبية'],
    [/شرقي(?:ه|ة)?/, 'شرقية'],
    [/غربي(?:ه|ة)?/, 'غربية'],
  ].filter(([pattern]) => (pattern as RegExp).test(flat)).map(([, label]) => label as string);
  if (directions.length) fields[isRequest ? 'preferredFrontages' : 'frontages'] = directions.join('، ');

  const planMatch = flat.match(/رقم\s*المخطط\s*([A-Za-z0-9-]+)/) || flat.match(/مخطط\s*رقم\s*([A-Za-z0-9-]+)/) || flat.match(/مخطط\s+([A-Za-z0-9-]+)/);
  if (planMatch) fields.planNo = planMatch[1];
  const plotMatch = flat.match(/رقم\s*القطع[ههة]\s*([A-Za-z0-9-]+)/) || flat.match(/قطع[ههة]\s*رقم\s*([A-Za-z0-9-]+)/);
  if (plotMatch) fields.plotNo = plotMatch[1];
  const blockMatch = flat.match(/(?:رقم\s*)?بلك\s*([A-Za-z0-9-]+)/) || flat.match(/(?:رقم\s*)?بلوك\s*([A-Za-z0-9-]+)/);
  if (blockMatch) fields.blockNo = blockMatch[1];
  const advertisementMatch = flat.match(/(?:رقم\s*(?:العرض|الاعلان)|عرض\s*رقم)\s*[:：#-]?\s*([A-Za-z0-9-]+)/i);
  if (advertisementMatch) fields.advertisementNo = advertisementMatch[1];
  const lengthsMatch = flat.match(/(?:اطوالها|اطوال|الأطوال|الاطوال|الأضلاع|الاضلاع)\s*[:：]?\s*([0-9.,]+\s*(?:[xX×]|في)\s*[0-9.,]+)/);
  if (lengthsMatch) fields.lengths = lengthsMatch[1].replace(/\s+/g, '').replace(/(?:[xX]|في)/g, '×');
  if (/واصله?\s+الكهرباء|واصلها\s+الكهرباء|الكهرباء\s+واصله?|كهرب/.test(flat)) fields.electricity = true;

  // ---- price per meter ----
  // Keep rates separate from total prices. Broker messages commonly say
  // "السوم 10,000 ريال للمتر" and "البيع 12,000 ريال للمتر".
  let bidMeterPrice: number | undefined;
  let askMeterPrice: number | undefined;
  const labeledMeterRates = [...flat.matchAll(/(سعر\s+البيع|سعر\s+السوم|السوم|سوم|شور|شوري|سيمت|وصلت|وصل|البيع|الحد|حد|الصافي|صافي)\s*(\d[\d,.]*(?:\.\d+)?)\s*(مليون|ملايين|الف|ألف)?\s*(?:ر\.?\s*س|ريال)?\s*(?:ل(?:ل)?(?:متر|م2|م²)|\/\s*(?:متر|م2|م²))/g)];
  for (const rate of labeledMeterRates) {
    const value = toAmount(rate[2], rate[3]);
    if (!value || value >= 1_000_000) continue;
    if (/سوم|شور|سيمت|وصلت/.test(rate[1])) bidMeterPrice = value;
    else askMeterPrice = value;
  }
  const genericMeterRate = flat.match(/(?:سعر\s*)?المتر\s*(?:[:：=]|ب)?\s*(\d[\d,.]*(?:\.\d+)?)(?:\s*(مليون|ملايين|الف|ألف))?/);
  const genericMeterPrice = genericMeterRate ? toAmount(genericMeterRate[1], genericMeterRate[2]) : undefined;
  if (askMeterPrice ?? genericMeterPrice) fields.meterPrice = askMeterPrice ?? genericMeterPrice;

  // ---- villa-specific ----
  if (/درج\s*صاله|درج\s*صالة/.test(flat)) fields.stairType = 'صالة';
  else if (/جانبين/.test(flat)) fields.stairType = 'جانبين';
  if (/يسكنها\s*المالك/.test(flat)) fields.occupancy = 'يسكنها المالك';
  else if (/جاهزه|جاهزة/.test(flat)) fields.occupancy = 'جاهزة';
  if (/عليها\s*قرض/.test(flat)) fields.hasLoan = true;
  if (/موجره|مؤجره|مأجوره/.test(flat)) fields.rented = true;
  if (/بئر|بير/.test(flat)) fields.waterWell = true;
  if (/كهرب|الكهرباء/.test(flat) && propertyType === 'farm') fields.electricity = true;
  const treesMatch = flat.match(/(\d+)\s*(?:شجره|شجرة|نخله|نخلة)/);
  if (treesMatch) fields.treesCount = parseInt(treesMatch[1], 10);
  const floorsMatch = flat.match(/(\d+)\s*(?:دور|ادوار|أدوار|طوابق|طابق)/);
  if (floorsMatch) fields.floors = parseInt(floorsMatch[1], 10);
  const builtUpMatch = flat.match(/(?:المسطحات\s+البنائيه|مسطحات\s+بنائيه)[^0-9]{0,12}(\d[\d,]*)/);
  if (builtUpMatch) fields.builtUpArea = toAmount(builtUpMatch[1]);
  const basementMatch = flat.match(/(\d+)\s*(?:ادوار\s+)?بدروم/) || flat.match(/بدروم[^0-9]{0,12}(\d+)/);
  if (basementMatch) fields.basementFloors = parseInt(basementMatch[1], 10);
  const parkingPerBasementMatch = flat.match(/(?:سعه\s+)?المواقف[^0-9]{0,12}(\d+)\s*(?:سياره|سيارة)\s+لكل\s+بدروم/);
  if (parkingPerBasementMatch) fields.parkingPerBasement = parseInt(parkingPerBasementMatch[1], 10);
  const parkingTotalMatch = flat.match(/اجمالي\s*(\d+)\s*موقف/);
  if (parkingTotalMatch) fields.parkingTotal = parseInt(parkingTotalMatch[1], 10);
  if (/غير\s+مؤجر|غير\s+موجر/.test(flat)) fields.occupancyStatus = 'غير مؤجر حالياً';
  if (/تشطيب\s+فاخر|جاهز\s+للاستخدام/.test(flat)) fields.finishing = 'تشطيب فاخر وجاهز للاستخدام';
  const rentalOfferMatch = flat.match(/عرض\s+استئجار[^0-9]{0,16}(\d[\d,]*(?:\.\d+)?)\s*(مليون|ملايين|الف|ألف)?/);
  if (rentalOfferMatch) fields.rentalOfferAmount = toAmount(rentalOfferMatch[1], rentalOfferMatch[2]);
  if (/تحويله?\s+الى\s+فندق|مقر\s+رئيسي/.test(flat)) fields.conversionPotential = 'يصلح للتحويل إلى فندق فاخر أو مقر رئيسي للشركات';
  if (/لا\s+يشترط\s+التصرفات\s+العقاريه/.test(flat)) fields.transferTaxNote = 'الإفراغ لا يشترط التصرفات العقارية';

  const annualIncome = labeledMoneyAmount(flat, /(?:الدخل\s+السنوي|دخلها\s+السنوي|دخل\s+سنوي)/);
  if (annualIncome !== undefined) {
    fields.annualIncome = annualIncome;
    confidence.push(`الدخل السنوي: ${annualIncome.toLocaleString('en-US')} ر.س`);
  }
  const apartmentsMatch = flat.match(/(?:عدد\s+)?(\d+)\s*(?:شقق|وحدات\s+سكنيه)/);
  // Keep the explicit count as evidence even if a model temporarily chooses
  // the wrong type; it becomes visible as soon as "عمارة" is selected.
  if (apartmentsMatch) fields.apartmentsCount = parseInt(apartmentsMatch[1], 10);

  const contactNameMatch = flat.match(/(?:جوال|جواله|هاتف|للتواصل)\s*[^\d]{0,8}\d[\d\s-]{8,14}\s+([\u0600-\u06FF][\u0600-\u06FF\s]{1,30})(?=\s|$)/);
  let contactName = contactNameMatch?.[1]?.trim();
  if (!contactName && contactNumber) {
    const lines = raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    const contactLine = lines.findIndex((line) => /(?:wa\.me|واتس|واتساب|\+?966|05\d{8})/i.test(normalizeArabic(line)));
    const candidate = contactLine > 0 ? lines[contactLine - 1].replace(/[*_~]/g, '').trim() : '';
    if (/^[\u0600-\u06FF]+(?:\s+[\u0600-\u06FF]+){1,3}$/.test(candidate) && !/^(?:العرض|للمشتري|للتواصل)/.test(candidate)) {
      contactName = candidate;
    }
  }

  // ---- price: explicit سوم / حد keywords, multiplier must be adjacent ----
  let priceBid: number | undefined;
  let priceAsk: number | undefined;
  let priceMode: PriceMode = 'ask';
  let priceAmbiguous = false;

  const bidAmount = labeledPropertyPrice(flat, /(?:وصل(?:ت)?\s+السوم|السوم\s+(?:وصل|واصل)|سوم|شور|شورى|شوري|سيمت|وصلت|وصل|واصل|مسوم|سومت)/);
  const askAmount = labeledPropertyPrice(
    flat,
    hasOfferIntent
      ? /(?:سعر\s+البيع|سعر\s+الحد|الحد|الصافي|صافي|السعر|البيع|مطلوب|فرص[هة])/
      : /(?:سعر\s+البيع|سعر\s+الحد|الحد|الصافي|صافي|السعر|البيع|فرص[هة])/,
  );

  if (bidAmount !== undefined && !isPhoneLike(bidAmount, contactNumber)) {
    priceBid = bidAmount;
    confidence.push('سعر السوم (كلمة سوم/وصلت)');
  }
  if (askAmount !== undefined && !isPhoneLike(askAmount, contactNumber)) {
    priceAsk = askAmount;
    confidence.push('سعر الحد (كلمة حد/الصافي)');
  }

  if (priceBid !== undefined || priceAsk !== undefined) {
    // classify by which keyword appeared; سوم takes display priority when both exist
    priceMode = priceBid !== undefined ? 'bid' : 'ask';
  } else if (!hasAmbiguousSharedPrice && !hasUnpricedStatus) {
    // generic fallback: last big number that isn't area/street/age
    const generic = [...flat.matchAll(/(\d[\d,]{3,}(?:\.\d+)?)\s*(مليون|ملايين|الف|ألف|ر\.?س|ريال)?/g)]
      .filter((match) => !followsPerMeterUnit(flat, match) && !isInsideUrl(flat, match))
      .map((match) => ({ match, value: toAmount(match[1], match[2]) }))
      .filter(({ match, value }) => {
        const start = match.index ?? 0;
        const nearby = flat.slice(Math.max(0, start - 28), start);
        return value !== undefined && value >= 1000 && !/(?:مساح|شارع|قطعة|متر|رقم|مخطط)/.test(nearby) && !isPhoneLike(value, contactNumber) && value !== fields.area && value !== fields.streetWidth && value !== fields.age && String(value) !== String(fields.planNo) && String(value) !== String(fields.plotNo) && String(value) !== String(fields.blockNo);
      })
      .sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
    if (generic.length > 0) {
      priceAsk = generic[0].value!;
      priceMode = 'ask';
      priceAmbiguous = !/(?:مليون|ملايين|الف|ألف|ر\.?س|ريال)/.test(generic[0].match[0]);
    }
  }

  if (hasAmbiguousSharedPrice || hasUnpricedStatus) {
    // Shared-card money without a label is intentionally left blank for review.
    priceAsk = undefined;
    priceBid = undefined;
    priceAmbiguous = true;
  }

  if (priceBid !== undefined) confidence.push(`السوم: ${priceBid.toLocaleString('en-US')} ر.س`);
  if (priceAsk !== undefined) confidence.push(`الحد: ${priceAsk.toLocaleString('en-US')} ر.س`);

  const area = typeof fields.area === 'number' ? fields.area : undefined;
  const meterPrice = typeof fields.meterPrice === 'number' ? fields.meterPrice : undefined;
  if (!hasAmbiguousSharedPrice && !hasUnpricedStatus && (propertyType === 'land' || propertyType === 'block') && area) {
    if (meterPrice && priceAsk === undefined && priceBid === undefined) {
      priceAsk = landTotalFromMeter(meterPrice, area);
      if (priceAsk !== undefined) confidence.push(`تم حساب قيمة الأرض من سعر المتر: ${priceAsk.toLocaleString('en-US')} ر.س`);
    } else if (!meterPrice) {
      const basis = priceAsk ?? priceBid;
      const calculatedMeter = landMeterFromTotal(basis, area);
      if (calculatedMeter) {
        fields.meterPrice = calculatedMeter;
        confidence.push(`تم حساب سعر المتر: ${calculatedMeter.toLocaleString('en-US')} ر.س`);
      }
    }
    if (bidMeterPrice && priceBid === undefined) {
      priceBid = landTotalFromMeter(bidMeterPrice, area);
      if (priceBid !== undefined) confidence.push(`تم حساب السوم من سعر المتر: ${priceBid.toLocaleString('en-US')} ر.س`);
    }
  }

  const notes = raw
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/\s+/g, ' '))
    .filter(Boolean)
    .join('\n');
  return { kind, propertyType, category, status, district, city, priceBid, priceAsk, priceMode, priceAmbiguous, fields, contactNumber, contactName, notes, confidence };
}

/** Bidirectional land price: meter price × area */
export function landTotalFromMeter(meterPrice?: number, area?: number): number | undefined {
  if (meterPrice && area) return Math.round(meterPrice * area);
  return undefined;
}
export function landMeterFromTotal(total?: number, area?: number): number | undefined {
  if (total && area) return Math.round(total / area);
  return undefined;
}
