import type { ParsedListing } from './parser';
import type { ListingKind, PropertyCategory, PropertyType } from '@/ui/types';
import { reviewWarnings, type ReviewFlag } from '@/lib/review-warnings';

export type ServerPropertyData = {
  analysisSource?: 'openrouter' | 'local';
  /** Correlation id shared by the UI error, the API event and provider attempts. */
  requestId?: string;
  /** Stable Arabic review warnings computed by the server from the final data. */
  reviewFlags?: ReviewFlag[];
  recordType: 'offer' | 'request';
  transactionType: 'sale' | 'rent' | 'buy' | 'rent_request' | null;
  propertyType: 'land' | 'residential_land' | 'commercial_land' | 'villa' | 'apartment' | 'building' | 'block' | 'farm' | 'office' | 'shop' | 'rest_house' | 'floor' | 'tower' | 'warehouse' | 'other' | null;
  customPropertyType: string | null;
  category: PropertyCategory | null;
  city: string | null;
  districts: string[];
  locationKind?: 'scheme' | null;
  area: number | null;
  minimumArea: number | null;
  maximumArea: number | null;
  streetWidth: number | null;
  facade: string | null;
  facades: string[];
  price: number | null;
  priceBid?: number | null;
  maximumBudget: number | null;
  pricePerMeter: number | null;
  targetPricePerMeter: number | null;
  priceType: 'net' | 'negotiable' | 'unknown' | null;
  bedrooms: number | null;
  minimumBedrooms: number | null;
  bathrooms: number | null;
  propertyAge: number | null;
  maximumPropertyAge: number | null;
  apartmentsCount: number | null;
  licenseNumber: string | null;
  falLicenseNumber: string | null;
  advertisementNumber: string | null;
  contactNumber: string | null;
  description: string | null;
  lengths?: string | null;
  planNumber?: string | null;
  blockNumber?: string | null;
  plotNumber?: string | null;
  ownerName?: string | null;
  clientName?: string | null;
  technicalRequirements: string | null;
  builtUpArea: number | null;
  floors: number | null;
  basementFloors: number | null;
  parkingPerBasement: number | null;
  parkingTotal: number | null;
  rentalOfferAmount: number | null;
  occupancyStatus: string | null;
  finishing: string | null;
  conversionPotential: string | null;
  transferTaxNote: string | null;
  annualIncome: number | null;
  offerCapacity?: string | null;
  missingFields: string[];
  confidence: number;
};

export class AiExtractionRequestError extends Error {
  constructor(message: string, readonly retryable: boolean, readonly requestId: string, readonly category?: string) {
    super(message);
  }
}

/** The server answers within ~52s and Nginx gives up at 60s; wait a little longer than both. */
const CLIENT_DEADLINE_MS = 65_000;
/** Only a failure that came back quickly (connection refused, restart) is worth a silent retry. */
const FAST_FAILURE_RETRY_WINDOW_MS = 10_000;

export function newAnalysisRequestId() {
  const uuid = globalThis.crypto?.randomUUID?.();
  if (uuid) return uuid;
  return `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Short reference the broker can quote to support; it matches the server event's requestId prefix. */
export function requestReference(requestId: string) {
  return requestId.slice(0, 8);
}

function withReference(message: string, requestId: string) {
  return `${message} (مرجع: ${requestReference(requestId)})`;
}

async function requestExtraction(text: string, timeoutMs: number, requestId: string): Promise<ServerPropertyData> {
  const controller = new AbortController();
  const timeout = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  let response: Response;
  try {
    response = await fetch('/api/extract-property', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-request-id': requestId },
      signal: controller.signal,
      body: JSON.stringify({ text }),
    });
    const body = (await response.json().catch(() => null)) as (ServerPropertyData & { error?: string; retryable?: boolean; category?: string }) | null;
    if (!response.ok || !body) {
      // A proxy error without a JSON body (502/503) usually means the app is restarting.
      const retryable = body?.retryable ?? (response.status === 502 || response.status === 503);
      throw new AiExtractionRequestError(withReference(body?.error || 'تعذر تحليل النص عبر AI.', body?.requestId ?? requestId), retryable, body?.requestId ?? requestId, body?.category);
    }
    if (body.analysisSource === 'local') {
      throw new AiExtractionRequestError(withReference('لم يكتمل تحليل الإعلان عبر AI. النص محفوظ؛ أعد المحاولة.', requestId), false, requestId, 'legacy_local');
    }
    return { ...body, requestId: body.requestId ?? requestId };
  } catch (error) {
    if (error instanceof AiExtractionRequestError) throw error;
    const isTimeout = error instanceof DOMException && error.name === 'AbortError';
    throw new AiExtractionRequestError(
      withReference(isTimeout ? 'انتهت مهلة التحليل عبر AI. النص محفوظ؛ أعد المحاولة.' : 'تعذر الاتصال بخدمة التحليل عبر AI. النص محفوظ؛ أعد المحاولة.', requestId),
      !isTimeout,
      requestId,
      isTimeout ? 'timeout' : 'network',
    );
  } finally {
    globalThis.clearTimeout(timeout);
  }
}

export async function extractPropertyWithServerAI(text: string, timeoutMs = CLIENT_DEADLINE_MS, requestId = newAnalysisRequestId()): Promise<ServerPropertyData> {
  const started = Date.now();
  const deadline = started + timeoutMs;
  try {
    return await requestExtraction(text, timeoutMs, requestId);
  } catch (error) {
    if (!(error instanceof AiExtractionRequestError) || !error.retryable) throw error;
    const remaining = deadline - Date.now();
    // After a long wait the server may still be processing the first request;
    // a second request would only add provider load, so leave the retry to the broker.
    if (remaining <= 0 || Date.now() - started > FAST_FAILURE_RETRY_WINDOW_MS) throw error;
    return requestExtraction(text, remaining, `${requestId}-r1`);
  }
}

export async function transcribeWithServerAI(audio: Blob, filename = 'recording.webm'): Promise<string> {
  const formData = new FormData();
  formData.set('audio', audio, filename);
  const response = await fetch('/api/transcribe', { method: 'POST', body: formData });
  const body = (await response.json().catch(() => null)) as { text?: string; error?: string } | null;
  if (!response.ok || !body?.text) {
    throw new Error(body?.error || 'تعذر تحويل الصوت إلى نص.');
  }
  return body.text;
}

function propertyTypeFromAI(type: ServerPropertyData['propertyType']): PropertyType {
  if (type === 'villa') return 'villa';
  if (type === 'apartment') return 'apartment';
  if (type === 'building') return 'building';
  if (type === 'block') return 'block';
  if (type === 'warehouse') return 'warehouse';
  if (type === 'rest_house') return 'rest_house';
  if (type === 'office') return 'office';
  if (type === 'shop') return 'shop';
  if (type === 'tower') return 'tower';
  if (type === 'floor') return 'floor';
  if (type === 'farm') return 'farm';
  if (type === 'other') return 'other';
  if (type === 'land' || type === 'residential_land' || type === 'commercial_land') return 'land';
  return 'other';
}

export function parsedListingFromServerAI(data: ServerPropertyData, fallbackKind: ListingKind, sourceText = ''): ParsedListing & {
  adLicense?: string;
  falLicense?: string;
  category?: PropertyCategory;
  contactNumber?: string;
  contactName?: string;
  notes?: string;
} {
  const kind: ListingKind = data.recordType ?? fallbackKind;
  const propertyType = propertyTypeFromAI(data.propertyType);
  const status =
    kind === 'offer'
      ? data.transactionType === 'rent' || data.transactionType === 'rent_request'
        ? 'for_rent'
        : 'for_sale'
      : data.transactionType === 'rent' || data.transactionType === 'rent_request'
        ? 'rent'
        : 'buy';
  const fields: ParsedListing['fields'] = {};
  if (data.area) fields.area = data.area;
  if (data.minimumArea) fields.areaMin = data.minimumArea;
  if (data.maximumArea) fields.areaMax = data.maximumArea;
  if (data.streetWidth) fields.streetWidth = data.streetWidth;
  const frontageKey = kind === 'request' ? 'preferredFrontages' : 'frontages';
  if (data.facades.length) fields[frontageKey] = data.facades.join('، ');
  else if (data.facade) fields[frontageKey] = data.facade;
  if (data.pricePerMeter) fields.meterPrice = data.pricePerMeter;
  if (data.targetPricePerMeter) fields.targetMeterPrice = data.targetPricePerMeter;
  if (data.bedrooms) fields.bedrooms = data.bedrooms;
  if (data.minimumBedrooms) fields.minimumBedrooms = data.minimumBedrooms;
  if (data.bathrooms) fields.bathrooms = data.bathrooms;
  if (data.propertyAge !== null) fields.age = data.propertyAge;
  if (data.maximumPropertyAge !== null) fields.maxAge = data.maximumPropertyAge;
  if (data.apartmentsCount) fields.apartmentsCount = data.apartmentsCount;
  if (data.lengths) fields.lengths = data.lengths;
  if (data.planNumber) fields.planNo = data.planNumber;
  if (data.blockNumber) fields.blockNo = data.blockNumber;
  if (data.plotNumber) fields.plotNo = data.plotNumber;
  if (data.customPropertyType) fields.customPropertyType = data.customPropertyType;
  if (data.locationKind === 'scheme') fields.locationKind = 'scheme';
  if (data.districts.length > 1) fields.preferredDistricts = data.districts.join('، ');
  if (data.technicalRequirements) fields.technicalRequirements = data.technicalRequirements;
  if (data.builtUpArea) fields.builtUpArea = data.builtUpArea;
  if (data.floors) fields.floors = data.floors;
  if (data.basementFloors) fields.basementFloors = data.basementFloors;
  if (data.parkingPerBasement) fields.parkingPerBasement = data.parkingPerBasement;
  if (data.parkingTotal) fields.parkingTotal = data.parkingTotal;
  if (data.rentalOfferAmount) fields.rentalOfferAmount = data.rentalOfferAmount;
  if (data.occupancyStatus) fields.occupancyStatus = data.occupancyStatus;
  if (data.finishing) fields.finishing = data.finishing;
  if (data.conversionPotential) fields.conversionPotential = data.conversionPotential;
  if (data.transferTaxNote) fields.transferTaxNote = data.transferTaxNote;
  if (data.annualIncome) fields.annualIncome = data.annualIncome;
  if (data.offerCapacity) fields.offerCapacity = data.offerCapacity;

  // Review warnings come from a fixed Arabic contract, never from raw model text.
  const reviewFlags = data.reviewFlags ?? reviewWarnings(data, sourceText);
  const confidence = [
    data.analysisSource === 'local' ? 'تحليل محلي — راجع الحقول قبل الحفظ' : 'تمت مراجعة الحقول عبر AI',
    ...reviewFlags.map((flag) => flag.label),
  ];
  const priceAsk = kind === 'request' ? (data.maximumBudget ?? data.price ?? undefined) : (data.price ?? undefined);

  return {
    kind,
    propertyType,
    status,
    district: data.districts[0] ?? '',
    city: data.city ?? '',
    priceAsk,
    priceBid: data.priceBid ?? undefined,
    priceMode: data.priceBid ? 'bid' : 'ask',
    priceAmbiguous: data.priceType === 'unknown',
    fields,
    confidence,
    adLicense: data.advertisementNumber ?? data.licenseNumber ?? undefined,
    falLicense: data.falLicenseNumber ?? undefined,
    category: data.category ?? undefined,
    contactNumber: data.contactNumber ?? undefined,
    contactName: kind === 'offer' ? (data.ownerName ?? undefined) : (data.clientName ?? undefined),
    notes: data.description ?? undefined,
  };
}
