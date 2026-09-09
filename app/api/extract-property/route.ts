import { GoogleGenAI } from "@google/genai";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthenticatedRequest } from "@/lib/app-auth";
import { logAppEvent } from "@/lib/events";
import { normalizePropertyData } from "@/lib/normalize-property-data";
import { parseListingText } from "@/ui/lib/parser";
import { propertyJsonSchema } from "@/lib/property-schema";
import { getServerAiKey } from "@/lib/server-ai-keys";

export const runtime = "nodejs";

const DEFAULT_GEMINI_MODEL = "gemini-3.8-flash";
const DEFAULT_AI_TIMEOUT_MS = 12_000;
const AI_QUOTA_COOLDOWN_MS = 60_000;
let quotaCooldownUntil = 0;

const requestSchema = z.object({
  text: z.string().trim().min(1, "النص مطلوب.").max(6000, "النص طويل جداً. الحد الأقصى 6000 حرف."),
});

const SYSTEM_INSTRUCTION = `You are a strict Saudi real-estate message parser. Understand Modern Standard Arabic and Saudi broker dialect, including informal WhatsApp and spoken phrasing.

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
- Never put a phone number, plan number, plot number, block number, or street width into price, priceBid, pricePerMeter, or area. A phone is contactNumber only.
- Keep all uncategorized facts in description. Keep the original message available for review; do not discard lines because their formatting is poor.
- Extract offerCapacity when the message says مباشر، مع المالك، مع الوكيل، مع وسيط, or equivalent.
- Return only JSON matching the required schema.`;

type GeminiInteractionClient = {
  interactions?: {
    create(args: {
      model: string;
      input: string;
      system_instruction?: string;
      response_format: {
        type: "text";
        mime_type: "application/json";
        schema: unknown;
      };
      generation_config?: {
        thinking_level?: "low" | "medium" | "high";
      };
    }): Promise<unknown>;
  };
  models?: {
    generateContent(args: {
      model: string;
      contents: string;
      config: {
        systemInstruction: string;
        responseMimeType: "application/json";
        responseSchema: unknown;
        thinkingConfig?: {
          thinkingLevel: "low" | "medium" | "high";
        };
      };
    }): Promise<unknown>;
  };
};

function errorResponse(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

function extractResponseText(response: unknown): string | null {
  if (typeof response !== "object" || response === null) {
    return null;
  }

  const record = response as Record<string, unknown>;
  if (typeof record.output_text === "string") {
    return record.output_text;
  }

  if (typeof record.outputText === "string") {
    return record.outputText;
  }

  if (typeof record.text === "string") {
    return record.text;
  }

  if (typeof record.text === "function") {
    const text = (record.text as () => unknown)();
    return typeof text === "string" ? text : null;
  }

  return null;
}

function parseJsonResponse(value: string): unknown {
  const cleaned = value.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  return JSON.parse(cleaned);
}

function schemaPropertyType(value: string) {
  const map: Record<string, string> = {
    land: "residential_land", villa: "villa", apartment: "apartment", building: "building", block: "block",
    warehouse: "warehouse", rest_house: "rest_house", office: "office", shop: "shop", farm: "farm", tower: "tower", floor: "floor", other: "other",
  };
  return map[value] ?? "other";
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
    description: parsed.notes ?? text.trim(),
    lengths: fields.lengths ?? null,
    planNumber: fields.planNo ?? null,
    blockNumber: fields.blockNo ?? null,
    plotNumber: fields.plotNo ?? null,
    offerCapacity: fields.offerCapacity ?? null,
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

function applyDeterministicGuards(aiValue: unknown, text: string) {
  const source = aiValue && typeof aiValue === "object" ? { ...(aiValue as Record<string, unknown>) } : {};
  const local = parseListingText(text);
  const localFields = local.fields;
  const phone = local.contactNumber;
  if (phone) source.contactNumber = phone;

  // Explicit facts from the original message must win over an incomplete model response.
  // This is especially important when the AI provider is rate-limited or returns a weak guess.
  // Do not let the model invent a parent region (for example Riyadh) when the
  // message names only an explicit town such as ملهم, or names no city at all.
  source.city = local.city || null;
  if (local.district) source.districts = [local.district];
  if (local.kind) source.recordType = local.kind;
  if (local.kind === "offer") source.transactionType = local.status === "for_rent" ? "rent" : "sale";
  if (local.kind === "request") source.transactionType = local.status === "rent" ? "rent_request" : "buy";
  if (local.category) source.category = local.category;

  const normalizedText = text.replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/\s+/g, " ").trim();
  const explicitType = /(?:^|\s)(?:ارض|الارض|قطعه|القطعه|فيلا|الفيلا|فله|الفله|فلتين|فيلتين|فيلاين|فلل|شقه|الشقه|شقتين|شقق|عماره|العماره|عمارتين|عمائر|دور|الدور|دورين|ادوار|طابق|طوابق|بلك|البلك|مستودع|المستودع|استراحه|الاستراحه|شاليه|مكتب|المكتب|مكتبي|محل|المحل|مزرعه|المزرعه|مزرعتين|مزارع|برج|البرج|برجين|ابراج)(?=\s|$|[،,.!?؟])/.test(normalizedText) || /مبن[ىي]\s+مكتبي/.test(normalizedText);
  if (explicitType) {
    source.propertyType = schemaPropertyType(local.propertyType);
    if (localFields.customPropertyType) source.customPropertyType = localFields.customPropertyType;
  }

  // These labels have unambiguous syntax, so deterministic extraction wins over an AI guess.
  const trustedFields = ["area", "streetWidth", "lengths", "planNo", "blockNo", "plotNo", "meterPrice", "frontages", "electricity", "floors", "builtUpArea", "basementFloors", "parkingPerBasement", "parkingTotal", "annualIncome"];
  const fieldMap: Record<string, string> = { area: "area", streetWidth: "streetWidth", lengths: "lengths", planNo: "planNumber", blockNo: "blockNumber", plotNo: "plotNumber", meterPrice: "pricePerMeter", frontages: "facades", floors: "floors", builtUpArea: "builtUpArea", basementFloors: "basementFloors", parkingPerBasement: "parkingPerBasement", parkingTotal: "parkingTotal", annualIncome: "annualIncome" };
  for (const key of trustedFields) {
    const value = localFields[key];
    if (value !== undefined) {
      source[fieldMap[key] ?? key] = key === "frontages" && typeof value === "string" ? value.split(/[,،]/).map((item) => item.trim()).filter(Boolean) : value;
      if (key === "frontages" && typeof value === "string") source.facade = value;
    }
  }
  if (local.priceAsk !== undefined && !local.priceAmbiguous) {
    if (local.kind === "request") source.maximumBudget = local.priceAsk;
    else source.price = local.priceAsk;
  }
  if (local.priceBid !== undefined && !local.priceAmbiguous) source.priceBid = local.priceBid;
  if (!source.description || String(source.description).trim().length < 12 || local.notes) source.description = local.notes?.trim() || text.trim();
  const capacity = text.match(/(?:العرض\s+)?(?:مباشر\s+مع\s+المالك|مع\s+المالك|مع\s+الوكيل|مع\s+المباشر|مع\s+وسيط|مباشر)/i)?.[0];
  if (capacity) source.offerCapacity = capacity.trim();
  return source;
}

async function extractWithGemini(client: GoogleGenAI, text: string) {
  const model = process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL;
  const typedClient = client as unknown as GeminiInteractionClient;
  const input = `النص العقاري:\n${text}`;

  if (typedClient.interactions?.create) {
    return typedClient.interactions.create({
      model,
      input,
      system_instruction: SYSTEM_INSTRUCTION,
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: propertyJsonSchema,
      },
      generation_config: { thinking_level: "low" },
    });
  }

  if (typedClient.models?.generateContent) {
    return typedClient.models.generateContent({
      model,
      contents: input,
      config: {
        systemInstruction: SYSTEM_INSTRUCTION,
        responseMimeType: "application/json",
        responseSchema: propertyJsonSchema,
        thinkingConfig: { thinkingLevel: "low" },
      },
    });
  }

  throw new Error("Gemini SDK does not expose a supported content method.");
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
    const client = new GoogleGenAI({ apiKey });
    const response = await withTimeout(extractWithGemini(client, parsedRequest.data.text), aiTimeoutMs());
    const responseText = extractResponseText(response);

    if (!responseText) {
      throw new Error("Gemini returned no readable data.");
    }

    const json = parseJsonResponse(responseText);
    const normalized = normalizePropertyData(applyDeterministicGuards(json, parsedRequest.data.text));
    await logAppEvent({ userId: user?.id, type: "ai_extract_success", entityType: "ai", metadata: { model: process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL } });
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
