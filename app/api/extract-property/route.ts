import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthenticatedRequest } from "@/lib/app-auth";
import { logAppEvent } from "@/lib/events";
import { normalizePropertyData } from "@/lib/normalize-property-data";
import { parseListingText } from "@/ui/lib/parser";
import { getServerAiKey } from "@/lib/server-ai-keys";
import { applyDeterministicGuards, buildGeminiExtractionInput, formatProfessionalDescription, schemaPropertyType } from "@/lib/property-ai-extraction";

export const runtime = "nodejs";

const DEFAULT_GEMINI_MODEL = "gemini-3.6-flash";
const DEFAULT_GEMINI_FALLBACK_MODELS: string[] = [];
const MAX_TEMPORARY_MODEL_ATTEMPTS = 2;
const MODEL_REQUEST_TIMEOUT_MS = 20_000;
// Gemini structured Arabic extraction can take longer than a plain text reply.
// Keep the broker-facing wait bounded, but allow one complete model response.
const DEFAULT_AI_TIMEOUT_MS = 25_000;
const AI_QUOTA_COOLDOWN_MS = 60_000;
let quotaCooldownUntil = 0;

const requestSchema = z.object({
  text: z.string().trim().min(1, "النص مطلوب.").max(6000, "النص طويل جداً. الحد الأقصى 6000 حرف."),
});

const SYSTEM_INSTRUCTION = `You are the production extraction engine for a Saudi real-estate broker platform. Extract a single WhatsApp or voice-transcript message into the supplied JSON schema with maximum factual accuracy. Understand Modern Standard Arabic and Saudi broker dialect, spelling mistakes, missing punctuation, Arabic-Indic digits, and shorthand.

Method, in order:
1. Read the original broker message line by line. It is the only source of truth.
2. Use the machine-detected facts only as a cross-check so explicit facts are not missed. If a hint conflicts with the original message, trust the original message.
3. Populate a field only when the message supports it. Do not turn a municipality, nearby city, map-provider label, or assumption into a city/district.
4. Preserve every meaningful detail that has no dedicated field inside description. Do not shorten away income, occupancy, payment, condition, services, counts, dates, broker comments, or wording that changes the commercial meaning.

Critical Saudi examples:
- "وصل السوم مليون و150 ألف" means priceBid = 1150000, never 150000.
- "السوم / 500" in a property offer means priceBid = 500000 unless a per-meter unit is explicitly present.
- "البيع فرق السوم" does not state a total sale price; keep price null and retain the phrase in description.
- "مخطط الخير" is a scheme locality: put "الخير" in districts and locationKind = "scheme". Do not invent Riyadh or any municipality as city.
- If the message says "للبيع أرض في ملهم", propertyType is land and city is "ملهم". Preserve the exact locality instead of replacing it with its parent region.
- An explicit land context (plan, plot, dimensions, area, street) can classify a property as land only when the message does not explicitly name another property type.
- "الدخل السنوي 133 ألف" means annualIncome = 133000. Monthly income stays in description unless a dedicated field exists.
- A phone, plan number, plot number, block number, area, street width, or license number is never a price.

Core classification:
- "للبيع", "للإيجار", "عندي", "متوفر", "الحد", and "السوم" normally describe an offer.
- "مطلوب", "عندي زبون", "عميل يبي", "يدور", and "أبحث عن" describe a request, even when no word equivalent to request is used.
- For an offer, sale/rent belongs in transactionType sale/rent. For a request, buying/renting belongs in buy/rent_request.

Saudi numeric language:
- Normalize Arabic-Indic digits and spoken values such as "ثلاثة مليون وثلاثمية", "3 مليون و330 ألف", "مليون و100", and "15 ألف للمتر" into full numeric values.
- Never confuse total price with price per meter. "15 ألف للمتر" goes only to pricePerMeter; calculate no total unless an exact total is stated.
- "الحد", "الصافي", "البيع", and the main stated offer amount go to price. "السوم", "سيمت", and "وصلت" go to priceBid. A request ceiling such as "ما يتجاوز" or "الميزانية" goes to maximumBudget.

Field placement:
- Put every district mentioned in districts. Put exact area in area; requested ranges in minimumArea/maximumArea.
- Preserve the visible property phrase for titles in customPropertyType when the text uses a compound, dual, or plural form. Examples: "مبنى مكتبي" stays customPropertyType "مبنى مكتبي" with propertyType office; "برجين" stays "برجين" with propertyType tower; "شقتين" stays "شقتين" with propertyType apartment; "فلتين" stays "فلتين" with propertyType villa; "عمارتين" stays "عمارتين" with propertyType building.
- For commercial/office building ads, put "مساحة الأرض" in area, "المسطحات البنائية" in builtUpArea, "عدد الأدوار" in floors, "أدوار بدروم" in basementFloors, parking count per basement in parkingPerBasement, total parking capacity in parkingTotal, "عرض استئجار" in rentalOfferAmount, "غير مؤجر حالياً" or similar in occupancyStatus, finishing/readiness wording in finishing, hotel/headquarters conversion wording in conversionPotential, and disposition/real-estate transaction tax wording in transferTaxNote.
- Put all directions in facades. Put exact age in propertyAge and request ceilings such as "لا يتجاوز عمره 10 سنوات" in maximumPropertyAge.
- Distinguish FAL license from real-estate advertisement/advertiser number. Use falLicenseNumber only when FAL is explicit; use advertisementNumber for "رقم الإعلان", "رقم المعلن", or an explicitly identified ad license. If the text merely says "رقم الترخيص" and context is ambiguous, use licenseNumber and flag it in missingFields.
- Put an explicitly stated yearly income such as "الدخل السنوي 133 ألف" in annualIncome. Keep monthly income and all rent/payment detail in description too.
- Preserve every meaningful fact without a dedicated field in description. This includes income, financing, occupancy, furnishing, contract duration, building details, payment terms, nearby services, electricity/water availability, "قدامي اثنين", and broker comments. Do not leave description empty when the message contains any extra notes.
- Set category only when residential/commercial/industrial/agricultural is explicit or linguistically inseparable from the type (for example "أرض سكنية").

Safety:
- Extract only facts in the supplied message. Never infer city, district, contact, price, license, or property characteristics.
- Unknown scalar fields must be null and unknown lists must be empty.
- missingFields must name important review items that are absent or genuinely ambiguous.
- description must be concise Arabic and faithful to the message, with no marketing inventions.
- Write description as a polished Arabic broker note of one to three concise sentences. Rephrase the facts naturally; do not copy lines from the source message or repeat raw URLs, phone numbers, field labels, or decorative marks.
- Never put a phone number, plan number, plot number, block number, or street width into price, priceBid, pricePerMeter, or area. A phone is contactNumber only.
- Keep all uncategorized facts in description. Keep the original message available for review; do not discard lines because their formatting is poor.
- Extract offerCapacity when the message says مباشر، مع المالك، مع الوكيل، مع وسيط, or equivalent.
- Return only a JSON object. Numeric values must be raw JSON numbers with no units or separators; unknown scalar values must be null and unknown lists must be empty.`;

function errorResponse(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

function parseJsonResponse(value: string): unknown {
  const cleaned = value.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  return JSON.parse(cleaned);
}

function localFallback(text: string) {
  const parsed = parseListingText(text);
  const fields = parsed.fields;
  return normalizePropertyData({
    recordType: parsed.kind,
    transactionType: parsed.kind === "offer" ? (parsed.status === "for_rent" ? "rent" : "sale") : (parsed.status === "rent" ? "rent_request" : "buy"),
    propertyType: schemaPropertyType(parsed.propertyType),
    customPropertyType: fields.customPropertyType ?? null,
    category: parsed.category ?? null,
    city: parsed.city || null,
    districts: parsed.district ? [parsed.district] : [],
    locationKind: fields.locationKind === "scheme" ? "scheme" : null,
    area: fields.area ?? null,
    minimumArea: fields.areaMin ?? null,
    maximumArea: fields.areaMax ?? null,
    streetWidth: fields.streetWidth ?? null,
    facade: fields.frontages ?? null,
    facades: typeof fields.frontages === "string" ? fields.frontages.split(/[,،]/).map((item) => item.trim()).filter(Boolean) : [],
    price: parsed.kind === "request" ? null : parsed.priceAsk ?? null,
    priceBid: parsed.priceBid ?? null,
    maximumBudget: parsed.kind === "request" ? parsed.priceAsk ?? null : null,
    pricePerMeter: fields.meterPrice ?? null,
    priceType: parsed.priceAmbiguous ? "unknown" : parsed.priceMode === "bid" ? "negotiable" : "net",
    contactNumber: parsed.contactNumber ?? null,
    ownerName: parsed.kind === "offer" ? parsed.contactName ?? null : null,
    clientName: parsed.kind === "request" ? parsed.contactName ?? null : null,
    description: formatProfessionalDescription(text, parsed),
    lengths: fields.lengths ?? null,
    planNumber: fields.planNo ?? null,
    blockNumber: fields.blockNo ?? null,
    plotNumber: fields.plotNo ?? null,
    offerCapacity: fields.offerCapacity ?? null,
    advertisementNumber: fields.advertisementNo ?? null,
    bedrooms: fields.bedrooms ?? null,
    bathrooms: fields.bathrooms ?? null,
    propertyAge: fields.age ?? null,
    floors: fields.floors ?? null,
    builtUpArea: fields.builtUpArea ?? null,
    basementFloors: fields.basementFloors ?? null,
    parkingPerBasement: fields.parkingPerBasement ?? null,
    parkingTotal: fields.parkingTotal ?? null,
    rentalOfferAmount: fields.rentalOfferAmount ?? null,
    occupancyStatus: fields.occupancyStatus ?? null,
    finishing: fields.finishing ?? null,
    conversionPotential: fields.conversionPotential ?? null,
    transferTaxNote: fields.transferTaxNote ?? null,
    annualIncome: fields.annualIncome ?? null,
    missingFields: [],
    confidence: 0.55,
  });
}

function modelCandidates() {
  const configured = process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL;
  const environmentFallbacks = (process.env.GEMINI_FALLBACK_MODELS || "").split(",").map((value) => value.trim()).filter(Boolean);
  return [...new Set([configured, ...environmentFallbacks, ...DEFAULT_GEMINI_FALLBACK_MODELS])];
}

function isTemporaryProviderError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return /\b(?:429|500|502|503|504)\b|UNAVAILABLE|high demand|timeout|temporarily/i.test(message);
}

async function invokeGeminiModel(apiKey: string, model: string, input: string) {
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-goog-api-key": apiKey,
    },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM_INSTRUCTION }] },
      contents: [{ parts: [{ text: input }] }],
      generationConfig: {
        temperature: 0,
        maxOutputTokens: 1_024,
        responseMimeType: "application/json",
        thinkingConfig: { thinkingLevel: "minimal" },
      },
    }),
  });
  const body = await response.text();
  if (!response.ok) throw new Error(body.slice(0, 1_000));

  const parsed = JSON.parse(body) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
  const responseText = parsed.candidates?.[0]?.content?.parts?.map((part) => part.text || "").join("").trim();
  if (!responseText) throw new Error("Gemini returned no readable data.");
  return responseText;
}

async function extractWithGemini(apiKey: string, text: string) {
  const input = buildGeminiExtractionInput(text);
  let lastError: unknown;
  for (const model of modelCandidates()) {
    for (let attempt = 0; attempt < MAX_TEMPORARY_MODEL_ATTEMPTS; attempt += 1) {
      try {
        const responseText = await withTimeout(invokeGeminiModel(apiKey, model, input), MODEL_REQUEST_TIMEOUT_MS);
        return { responseText, model };
      } catch (error) {
        lastError = error;
        if (!isTemporaryProviderError(error) || attempt === MAX_TEMPORARY_MODEL_ATTEMPTS - 1) break;
        // Gemini's high-demand responses are transient; one brief retry is more
        // reliable than immediately presenting the lower-confidence local parser.
        await new Promise((resolve) => setTimeout(resolve, 750));
      }
    }
  }
  throw lastError ?? new Error("Gemini did not return a response.");
}

function aiTimeoutMs() {
  const configured = Number(process.env.AI_EXTRACTION_TIMEOUT_MS);
  return Number.isFinite(configured) && configured >= 3_000 && configured <= 30_000 ? configured : DEFAULT_AI_TIMEOUT_MS;
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const guarded = Promise.resolve(promise);
  try {
    return await new Promise<T>((resolve, reject) => {
      timer = setTimeout(() => reject(new Error(`AI extraction timed out after ${timeoutMs}ms.`)), timeoutMs);
      guarded.then(resolve, reject);
    });
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function POST(request: Request) {
  const { user, response: authFailure } = await requireAuthenticatedRequest();
  if (authFailure) {
    return authFailure;
  }

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return errorResponse("صيغة الطلب غير صحيحة. أرسل JSON يحتوي على text.");
  }

  const parsedRequest = requestSchema.safeParse(payload);
  if (!parsedRequest.success) {
    return errorResponse(parsedRequest.error.issues[0]?.message ?? "النص غير صالح.");
  }

  const apiKey = getServerAiKey("GEMINI_API_KEY");
  if (!apiKey) {
    return NextResponse.json({ ...localFallback(parsedRequest.data.text), analysisSource: "local" });
  }
  if (Date.now() < quotaCooldownUntil) {
    // Google explicitly returns a retry window for free-tier quota failures.
    // Do not make every broker wait for the same known-failed remote request.
    return NextResponse.json({ ...localFallback(parsedRequest.data.text), analysisSource: "local" });
  }

  try {
    const result = await withTimeout(extractWithGemini(apiKey, parsedRequest.data.text), aiTimeoutMs());
    const json = parseJsonResponse(result.responseText);
    const normalized = normalizePropertyData(applyDeterministicGuards(json, parsedRequest.data.text));
    await logAppEvent({ userId: user?.id, type: "ai_extract_success", entityType: "ai", metadata: { model: result.model } });
    return NextResponse.json({ ...normalized, analysisSource: "gemini" });
  } catch (error) {
    const reason = error instanceof Error ? error.message.replace(/\s+/g, " ").slice(0, 500) : "Unknown AI extraction failure";
    if (/\b429\b|quota exceeded|rate limit/i.test(reason)) quotaCooldownUntil = Date.now() + AI_QUOTA_COOLDOWN_MS;
    console.error("AI property extraction failed", { userId: user?.id ?? null, reason });
    await logAppEvent({
      userId: user?.id,
      type: "ai_extract_failed",
      entityType: "ai",
      metadata: { model: process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL, reason },
    });
    return NextResponse.json({ ...localFallback(parsedRequest.data.text), analysisSource: "local" });
  }
}
