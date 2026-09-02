import type { Listing, PropertyType } from '@/ui/types';
import { normalizeArabic } from './parser';

export interface ListingSearchFilters {
  propertyType: PropertyType | null;
  city: string | null;
  districts: string[];
  minArea: number | null;
  maxArea: number | null;
  minPrice: number | null;
  maxPrice: number | null;
  streetWidth: number | null;
  facades: string[];
  keywords: string[];
  transaction: 'sale' | 'rent' | 'buy' | 'rent_request' | null;
}

export async function analyzeListingSearch(query: string): Promise<ListingSearchFilters> {
  const local = localSearchFilters(query);
  if (local) return local;
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 8000);
  const response = await fetch('/api/search-listings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
    signal: controller.signal,
  }).finally(() => window.clearTimeout(timeout));
  const body = (await response.json().catch(() => null)) as (ListingSearchFilters & { error?: string }) | null;
  if (!response.ok || !body) throw new Error(body?.error || 'تعذر تحليل عبارة البحث.');
  return body;
}

function localSearchFilters(query: string): ListingSearchFilters | null {
  const text = normalizeArabic(query).replace(/\s+/g, ' ').trim();
  const areaRange = text.match(/مساح(?:ه|ة)?\s*(?:بين|من)\s*(\d[\d,.]*)\s*(?:و|الى|إلى|حتى|-)\s*(\d[\d,.]*)/);
  const areaMin = text.match(/مساح(?:ه|ة)?\s*(\d[\d,.]*)\s*(?:فأكثر|فاكثر|او اكثر|على الاقل)/);
  const streetWidth = text.match(/(?:عرض\s*الشارع|شارع)\s*(\d{1,3})/);
  const facadeWords = ['شماليه', 'جنوبيه', 'شرقيه', 'غربيه'].filter((direction) => text.includes(direction));
  const propertyMap: Array<[RegExp, PropertyType]> = [
    [/فيلا|فله/, 'villa'], [/شقه/, 'apartment'], [/عماره/, 'building'], [/بلك/, 'block'], [/استراحه/, 'rest_house'], [/مكتب/, 'office'], [/محل/, 'shop'], [/مزرعه/, 'farm'], [/دور/, 'floor'], [/ارض|قطعه/, 'land'],
  ];
  const propertyType = propertyMap.find(([pattern]) => pattern.test(text))?.[1] ?? null;
  const city = ['الرياض', 'جده', 'مكه', 'المدينه', 'الدمام', 'الخبر', 'بريده'].find((item) => text.includes(item)) ?? null;
  const districts = [...text.matchAll(/حي\s+([\u0600-\u06FF]{2,}(?:\s+[\u0600-\u06FF]{2,})?)/g)].map((match) => match[1]);
  const transaction = /استئجار|ايجار|للايجار/.test(text) ? (/مطلوب|نبحث|يدور/.test(text) ? 'rent_request' : 'rent') : /شراء|مطلوب|نبحث|يدور/.test(text) ? 'buy' : /بيع|للبيع/.test(text) ? 'sale' : null;
  const number = (value: string) => Number(value.replace(/[,،]/g, ''));
  if (!areaRange && !areaMin && !streetWidth && !facadeWords.length && !propertyType && !city && !districts.length && !transaction) {
    const keywords = text.split(/\s+/).filter((word) => word.length > 1);
    return keywords.length ? { propertyType: null, city: null, districts: [], minArea: null, maxArea: null, minPrice: null, maxPrice: null, streetWidth: null, facades: [], keywords, transaction: null } : null;
  }
  return { propertyType, city, districts, minArea: areaRange ? number(areaRange[1]) : areaMin ? number(areaMin[1]) : null, maxArea: areaRange ? number(areaRange[2]) : null, minPrice: null, maxPrice: null, streetWidth: streetWidth ? Number(streetWidth[1]) : null, facades: facadeWords, keywords: [], transaction };
}

export function matchesAiSearch(listing: Listing, filters: ListingSearchFilters): boolean {
  const area = typeof listing.fields.area === 'number' ? listing.fields.area : undefined;
  const amount = listing.priceAsk ?? listing.priceBid;
  const streetWidth = typeof listing.fields.streetWidth === 'number' ? listing.fields.streetWidth : undefined;
  const facades = String(listing.fields.frontages ?? listing.fields.frontage ?? '').split(/[,،]/).map((value) => normalizeArabic(value.trim())).filter(Boolean);
  if (filters.propertyType && listing.propertyType !== filters.propertyType) return false;
  const searchable = normalizeArabic([
    listing.title,
    listing.city,
    listing.district,
    listing.ownerName,
    listing.ownerPhone,
    listing.clientName,
    listing.clientPhone,
    listing.notes,
    listing.rawText,
    ...Object.values(listing.fields).map((value) => String(value ?? '')),
  ].filter(Boolean).join(' '));
  if (filters.keywords.length && !filters.keywords.every((keyword) => searchable.includes(normalizeArabic(keyword)))) return false;
  if (filters.city && !normalizeArabic(listing.city).includes(normalizeArabic(filters.city))) return false;
  if (filters.districts.length && !filters.districts.some((district) => normalizeArabic(listing.district).includes(normalizeArabic(district)) || normalizeArabic(String(listing.fields.preferredDistricts ?? '')).includes(normalizeArabic(district)))) return false;
  if (filters.minArea !== null && (area === undefined || area < filters.minArea)) return false;
  if (filters.maxArea !== null && (area === undefined || area > filters.maxArea)) return false;
  if (filters.minPrice !== null && (amount === undefined || amount < filters.minPrice)) return false;
  if (filters.maxPrice !== null && (amount === undefined || amount > filters.maxPrice)) return false;
  if (filters.streetWidth !== null && streetWidth !== filters.streetWidth) return false;
  if (filters.facades.length && !filters.facades.every((facade) => facades.includes(normalizeArabic(facade)))) return false;
  if (filters.transaction === 'rent' && listing.status !== 'for_rent') return false;
  if (filters.transaction === 'sale' && listing.status !== 'for_sale') return false;
  if (filters.transaction === 'buy' && listing.status !== 'buy') return false;
  if (filters.transaction === 'rent_request' && listing.status !== 'rent') return false;
  return true;
}
