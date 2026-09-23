import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthenticatedRequest } from "@/lib/app-auth";
import { logAppEvent } from "@/lib/events";
import { normalizePropertyData } from "@/lib/normalize-property-data";
import { propertyJsonSchema } from "@/lib/property-schema";
import { parseListingText } from "@/ui/lib/parser";
import { getServerAiKey } from "@/lib/server-ai-keys";
import { applyDeterministicGuards, buildGeminiExtractionInput, formatProfessionalDescription, schemaPropertyType } from "@/lib/property-ai-extraction";

export const runtime = "nodejs";

const DEFAULT_GEMINI_MODEL = "gemini-3.6-flash";
const DEFAULT_GEMINI_FALLBACK_MODELS = ["gemini-3.8-flash", "gemini-flash-latest"];
const MODEL_REQUEST_TIMEOUT_MS = 10_000;
// Gemini structured Arabic extraction can take longer than a plain text reply.
// Keep the broker-facing wait bounded while allowing a second model to answer.
const DEFAULT_AI_TIMEOUT_MS = 22_000;
const MODEL_COOLDOWN_MS = 30_000;
const MIN_MODEL_REMAINING_MS = 1_500;
const modelCooldownUntil = new Map<string, number>();

const requestSchema = z.object({
  text: z.string().trim().min(1, "النص مطلوب.").max(6000, "النص طويل جداً. الحد الأقصى 6000 حرف."),
});

const SYSTEM_INSTRUCTION = `أنت محرك استخراج بيانات احترافي لمنصة وساطة عقارية سعودية. مهمتك فهم رسالة واتساب أو تفريغ صوتي واحد كما يفهمه وسيط عقاري خبير، ثم إعادة جميع الحقائق في مخطط JSON المرفق.

منهج العمل الإلزامي:
1. اقرأ النص الأصلي سطراً سطراً؛ هو مصدر الحقيقة الوحيد. المعلومات الآلية المرفقة مجرد قرائن، وليست حقائق ملزمة.
2. حدّد أولاً هل الرسالة عرض قائم أم طلب من عميل، ثم نوع المعاملة، نوع العقار، الموقع، الأرقام، جهة التواصل، وبعدها التفاصيل.
3. ضع كل حقيقة في الحقل المناسب. لا تترك معلومة تجارية مهمة بلا حقل أو بلا ذكر مرتب في description.
4. إن لم تكن المعلومة صريحة، أرجع null أو [] ولا تخمّن. لا تحوّل بلدية أو حي أو نتيجة خريطة إلى مدينة، ولا تستنتج غرض العقار أو تصنيفه من دون دليل.

تمييز العرض والطلب:
- الإعلان عرض عندما يصف عقاراً موجوداً للبيع أو الإيجار، مثل: للبيع، البيع، الحد، السوم، مع المالك، عرض، متاح. كلمة "مطلوب" إذا تبعها مبلغ في إعلان بيع تفصيلي تعني السعر المطلوب، وليست طلب عميل.
- الإعلان طلب فقط عندما يبحث عميل عن عقار، مثل: مطلوب شراء فيلا، عندي عميل يبي، أبحث عن، يدور، ميزانية العميل.
- العرض للبيع: recordType=offer وtransactionType=sale. العرض للإيجار: offer/rent. طلب الشراء: request/buy. طلب الاستئجار: request/rent_request.

نوع العقار والتصنيف:
- الشقة، الفيلا، الدور، الدبلكس عقارات سكنية: category=residential حتى لو لم تكتب كلمة سكني.
- العمارة التي تضم شققاً أو تذكر عدد شقق هي propertyType=building وcategory=residential. كلمة "شقة" في وصف وحدات العمارة أو عددها ليست نوع العقار المعروض ولا تدخل في عنوانه.
- الأرض السكنية residential_land؛ الأرض التجارية commercial_land؛ أما أرض بلا وصف فلا تخمّن استعمالاً.
- لا تجعل "دور أرضي" نوع العقار دوراً إذا كان النص يعرّف العقار كشقة؛ هو تفصيل داخل الشقة. ولا تجعل "مجمع" أو "كمباوند" جزءاً من اسم الحي.
- احفظ الصيغ المركبة أو الجمع في customPropertyType عندما تضيف معنى واضحاً، مثل شقق مودرن، فلتين، مبنى مكتبي.

الأرقام السعودية:
- حوّل الأرقام العربية والهجينة إلى أرقام JSON بلا فواصل أو وحدات.
- "مليون و150 ألف" = 1150000، و"السوم / 500" في عرض = 500000 ما لم يقل للمتر.
- السعر الإجمالي في price؛ السوم في priceBid؛ سعر المتر في pricePerMeter فقط؛ ميزانية طلب العميل في maximumBudget.
- رقم جوال أو مخطط أو قطعة أو بلك أو شارع أو مساحة أو رخصة ليس سعراً أبداً.
- عند لصق رسالة مشاركة من المنصة فيها رابط notere.net/s وسطر مبلغ منفرد، لا تعتبر المبلغ سعراً أو سعر متر إلا إذا كُتب بجواره وسم صريح مثل السوم أو الحد أو سعر البيع. بيانات "الوسيط" تخص الناشر وليست مالك العقار أو العميل.
- عبارة مثل "السعر: على السوم" أو "على السوم" من دون رقم تعني أن السعر غير معلن: اجعل price وpriceBid وpricePerMeter null. رقم المخطط أو القطعة أو الرخصة لا يتحول إلى سعر ولو كان ملتصقاً باسم المخطط، مثل "مخطط الخير3543".
- استخرج الدخل السنوي إلى annualIncome، واترك الدخل الشهري وطريقة السداد والتأجير في description إن لم يكن لها حقل مخصص.

الموقع والحقول:
- احفظ المدينة أو البلدة المكتوبة كما هي. مثال: "للبيع أرض في ملهم" المدينة ملهم، ولا تستبدلها بالرياض. "مخطط الخير" موقع مخطط: districts=["الخير"] وlocationKind=scheme، ولا تخترع مدينة.
- ضع الحي فقط من عبارة حي صريحة، وتوقف قبل كلمات مثل مجمع أو كمباوند أو نوع العقار أو مساحة أو شارع.
- استخرج المساحة، المسطحات، الأطوال، عرض الشارع، الواجهات، المخطط، القطعة، البلك، الغرف، الحمامات، العمر، الدخل، عدد الشقق في العمارة إلى apartmentsCount، اتحاد الملاك، فال، رقم الإعلان، الصفة، الاسم والجوال متى وردت.
- صفة العرض offerCapacity إحدى القيم: مباشر، مع المالك، مع الوكيل، مع المباشر، العرض للمشتري. استخرجها من صيغ مثل "مباشر مع المالك" أو "مع المالك مباشرة" ولا تتركها فارغة متى وردت.

الملاحظات description:
- اكتب ملاحظة عربية مهنية خاصة بهذا الإعلان، من 3 إلى 6 جمل مترابطة بحسب حجم التفاصيل، وليست قالباً ثابتاً ولا نسخاً سطراً بسطر.
- أعد صياغة الحقائق بلغة واضحة ومرتبة، واحتفظ بالتفاصيل التي لا حقل لها: التشطيب، الأثاث، المداخل، الحديقة، المواقف، الخدمات، الأمن، المجمع، التأجير، الدخل، شروط البيع، التمويل، والملاحظات التجارية.
- لا تذكر رابطاً أو رقم جوال في description، ولا تضف صفة تسويقية أو استعمالاً أو ميزة لم ترد في النص.

التحقق النهائي:
- لا تختصر رقم 1,500,000 إلى 150,000، ولا تضع pricePerMeter في price.
- unknown scalar values=null، والقوائم المجهولة=[]، وكل الأرقام JSON numbers.
- missingFields يذكر فقط الحقول المهمة الغائبة أو الملتبسة فعلاً.
- أعد JSON فقط مطابقاً للمخطط.`;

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
    apartmentsCount: fields.apartmentsCount ?? null,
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

class GeminiRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly retryAfterMs: number | null = null,
  ) {
    super(message);
  }
}

function isTemporaryProviderError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return error instanceof GeminiRequestError
    ? error.status === 429 || error.status >= 500
    : /\b(?:429|500|502|503|504)\b|UNAVAILABLE|high demand|timeout|temporarily/i.test(message);
}

function thinkingLevelFor(model: string) {
  // Gemini 3.8/3.7 do not support "minimal"; the lower supported setting
  // keeps extraction responsive while allowing enough reasoning for Arabic ads.
  return /gemini-3\.(?:8|7)-flash/.test(model) ? "low" : "minimal";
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
        // The schema has many optional listing fields; leave enough room for a
        // complete structured response and an editorially useful description.
        maxOutputTokens: 1_536,
        responseMimeType: "application/json",
        responseJsonSchema: propertyJsonSchema,
        thinkingConfig: { thinkingLevel: thinkingLevelFor(model) },
      },
    }),
  });
  const body = await response.text();
  if (!response.ok) {
    let message = body.slice(0, 1_000);
    try {
      const parsed = JSON.parse(body) as { error?: { message?: string } };
      message = parsed.error?.message || message;
    } catch {
      // Keep the provider response text when it is not JSON.
    }
    const retryMatch = message.match(/retry in\s+([\d.]+)s/i);
    const retryAfterMs = retryMatch ? Math.ceil(Number(retryMatch[1]) * 1_000) : null;
    throw new GeminiRequestError(`Gemini ${response.status}: ${message}`, response.status, retryAfterMs);
  }

  const parsed = JSON.parse(body) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
  const responseText = parsed.candidates?.[0]?.content?.parts?.map((part) => part.text || "").join("").trim();
  if (!responseText) throw new Error("Gemini returned no readable data.");
  return responseText;
}

async function extractWithGemini(apiKey: string, text: string) {
  const input = buildGeminiExtractionInput(text);
  const deadline = Date.now() + aiTimeoutMs();
  let lastError: unknown;
  for (const model of modelCandidates()) {
    const cooldownUntil = modelCooldownUntil.get(model) ?? 0;
    if (cooldownUntil > Date.now()) continue;

    const remaining = deadline - Date.now();
    if (remaining < MIN_MODEL_REMAINING_MS) break;

    try {
      const requestTimeout = Math.min(MODEL_REQUEST_TIMEOUT_MS, remaining - 250);
      const responseText = await withTimeout(invokeGeminiModel(apiKey, model, input), requestTimeout);
      return { responseText, model };
    } catch (error) {
      lastError = error;
      if (isTemporaryProviderError(error)) {
        const retryAfterMs = error instanceof GeminiRequestError ? error.retryAfterMs : null;
        modelCooldownUntil.set(model, Date.now() + Math.min(retryAfterMs ?? MODEL_COOLDOWN_MS, 120_000));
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
  try {
    const result = await withTimeout(extractWithGemini(apiKey, parsedRequest.data.text), aiTimeoutMs());
    const json = parseJsonResponse(result.responseText);
    const normalized = normalizePropertyData(applyDeterministicGuards(json, parsedRequest.data.text));
    await logAppEvent({ userId: user?.id, type: "ai_extract_success", entityType: "ai", metadata: { model: result.model } });
    return NextResponse.json({ ...normalized, analysisSource: "gemini" });
  } catch (error) {
    const reason = error instanceof Error ? error.message.replace(/\s+/g, " ").slice(0, 500) : "Unknown AI extraction failure";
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
