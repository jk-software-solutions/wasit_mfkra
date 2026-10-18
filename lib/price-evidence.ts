import { normalizeArabic } from "@/ui/lib/parser";

/**
 * Deterministic evidence check for monetary values returned by the AI.
 * It never interprets the ad itself: it only verifies whether a returned amount
 * is literally supported by the source text, or was scaled from a bare number
 * such as "السوم 500" where the unit (ريال / ألف) was never written.
 */

export type MonetaryField = "price" | "priceBid" | "pricePerMeter" | "maximumBudget" | "annualIncome" | "rentalOfferAmount";

export type AmountEvidence = {
  field: MonetaryField;
  value: number;
  /**
   * stated: the amount (number + explicit unit word, or a composite such as "مليون و150 ألف") appears in the text.
   * scaled_bare_number: the model multiplied a number that has no unit word.
   * bare_small_number: a small bare number was copied as-is for a sale total.
   * unverified: no written amount matches (for example spelled-out numbers).
   */
  status: "stated" | "scaled_bare_number" | "bare_small_number" | "unverified";
  sourceToken?: string;
};

type NumberToken = { raw: string; value: number; unitMultiplier: number | null; perMeter: boolean; index: number; end: number };

const MONETARY_FIELDS: MonetaryField[] = ["price", "priceBid", "pricePerMeter", "maximumBudget", "annualIncome", "rentalOfferAmount"];
const TOTAL_PRICE_FIELDS = new Set<MonetaryField>(["price", "priceBid", "maximumBudget"]);
/** Below this, a bare sale amount is conventionally shorthand for thousands. */
const SMALL_SALE_AMOUNT = 10_000;

function tokenValue(token: string): number | undefined {
  const compact = token.replace(/\s/g, "");
  const separators = compact.match(/[.,]/g) ?? [];
  const decimalLike = separators.length === 1 && !/[.,]\d{3}$/.test(compact);
  const numeric = decimalLike ? compact.replace(",", ".") : compact.replace(/[.,]/g, "");
  if (!/^\d+(?:\.\d+)?$/.test(numeric)) return undefined;
  const value = Number(numeric);
  return Number.isFinite(value) ? value : undefined;
}

function unitMultiplier(following: string): number | null {
  const next = following.replace(/^[\s:/]*(?:ر\.?\s*س\s*)?/, "");
  if (/^(?:مليون|ملايين)/.test(next)) return 1_000_000;
  if (/^(?:الف|ألف|آلاف|الاف|k)/i.test(next)) return 1_000;
  return null;
}

function isPerMeter(following: string) {
  return /^\s*(?:م(?:2|²)|متر|م(?![\u0600-\u06FF]))/.test(following)
    || /^\s*(?:ر\.?\s*س|ريال)?\s*(?:ل(?:ل)?متر|\/\s*(?:متر|م2|م²))/.test(following);
}

export function numberTokens(text: string): NumberToken[] {
  const normalized = normalizeArabic(text);
  const tokens: NumberToken[] = [];
  const pattern = /\d+(?:[.,]\d+)*/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(normalized))) {
    const value = tokenValue(match[0]);
    if (value === undefined) continue;
    const end = match.index + match[0].length;
    const following = normalized.slice(end, end + 24);
    tokens.push({ raw: match[0], value, unitMultiplier: unitMultiplier(following), perMeter: isPerMeter(following), index: match.index, end });
  }
  return tokens;
}

/** Every amount the text states explicitly, including "مليون", "2.8 مليون" and "مليون و150 ألف". */
function statedAmounts(text: string, tokens: NumberToken[]): Array<{ value: number; raw: string }> {
  const normalized = normalizeArabic(text);
  const amounts: Array<{ value: number; raw: string }> = [];
  for (const token of tokens) {
    if (token.unitMultiplier === null) continue;
    amounts.push({ value: token.value * token.unitMultiplier, raw: token.raw });
  }
  // A bare "مليون" (no digit before it) means one million; "مليون و150 ألف" adds thousands.
  const bareMillion = /(?:مليون|ملايين)(?:\s*و?\s*(\d+(?:[.,]\d+)*)\s*(?:الف|ألف))?/g;
  let match: RegExpExecArray | null;
  while ((match = bareMillion.exec(normalized))) {
    const before = normalized.slice(Math.max(0, match.index - 3), match.index);
    if (/\d\s*$/.test(before)) continue;
    const thousands = match[1] ? (tokenValue(match[1]) ?? 0) * 1_000 : 0;
    amounts.push({ value: 1_000_000 + thousands, raw: match[0].trim() });
  }
  // "N مليون و M ألف": consecutive unit tokens that belong to one amount.
  for (let index = 0; index + 1 < tokens.length; index += 1) {
    const first = tokens[index];
    const second = tokens[index + 1];
    if (first.unitMultiplier === 1_000_000 && second.unitMultiplier === 1_000 && second.index - first.end < 16) {
      amounts.push({ value: first.value * 1_000_000 + second.value * 1_000, raw: `${first.raw} مليون و${second.raw} ألف` });
    }
  }
  return amounts;
}

function sameAmount(left: number, right: number) {
  return Math.abs(left - right) < 0.5;
}

export function auditMonetaryEvidence(
  data: Partial<Record<MonetaryField, number | null | undefined>> & { transactionType?: string | null },
  text: string,
): AmountEvidence[] {
  const tokens = numberTokens(text);
  const stated = statedAmounts(text, tokens);
  const isRental = data.transactionType === "rent" || data.transactionType === "rent_request";
  const evidence: AmountEvidence[] = [];

  for (const field of MONETARY_FIELDS) {
    const value = data[field];
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) continue;

    const explicit = stated.find((amount) => sameAmount(amount.value, value));
    if (explicit) {
      evidence.push({ field, value, status: "stated", sourceToken: explicit.raw });
      continue;
    }
    const literal = tokens.find((token) => token.unitMultiplier === null && sameAmount(token.value, value));
    if (literal) {
      const smallSaleTotal = TOTAL_PRICE_FIELDS.has(field) && !isRental && literal.value < SMALL_SALE_AMOUNT && !literal.perMeter;
      evidence.push({ field, value, status: smallSaleTotal ? "bare_small_number" : "stated", sourceToken: literal.raw });
      continue;
    }
    const scaled = tokens.find((token) => token.unitMultiplier === null && !token.perMeter && token.value < SMALL_SALE_AMOUNT
      && (sameAmount(token.value * 1_000, value) || sameAmount(token.value * 1_000_000, value)));
    if (scaled) {
      evidence.push({ field, value, status: "scaled_bare_number", sourceToken: scaled.raw });
      continue;
    }
    evidence.push({ field, value, status: "unverified" });
  }
  return evidence;
}

/** True when any total price amount depends on an unstated unit. */
export function hasAmbiguousPriceScale(evidence: AmountEvidence[]) {
  return evidence.some((item) => TOTAL_PRICE_FIELDS.has(item.field) && (item.status === "scaled_bare_number" || item.status === "bare_small_number"));
}
