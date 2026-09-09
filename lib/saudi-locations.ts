type ReverseAddress = Record<string, unknown>;

const riyadhMetroAliases = new Set([
  'الرياض', 'االرياض', 'منطقة الرياض', 'الريـاض', 'riyadh', 'riyadh city', 'riyadh municipality', 'riyadh region', 'riyadh province',
  'الدرعية', 'الدرعيه', 'diriyah', 'ad diriyah',
  'بلدية المعذر', 'المعذر', 'al maather', 'al maathar',
  'بلدية الشمال', 'الشمال',
  'بلدية العليا', 'العليا', 'بلدية الشميسي', 'الشميسي',
  'بلدية الروضة', 'الروضة', 'بلدية النسيم', 'النسيم',
  'بلدية الملز', 'الملز', 'بلدية نمار', 'نمار',
  'بلدية عرقة', 'عرقة', 'بلدية العريجاء', 'العريجاء',
  'بلدية البطحاء', 'البطحاء', 'بلدية الشفا', 'الشفا',
  'بلدية الحائر', 'الحائر', 'بلدية العزيزية', 'العزيزية',
  'بلدية السلي', 'السلي', 'بلدية المروج', 'المروج',
]);

const aliases: Record<string, string> = {
  'جده': 'جدة',
  'مكه': 'مكة',
  'المدينه': 'المدينة المنورة',
  'المدينة': 'المدينة المنورة',
  'بريده': 'بريدة',
};

function clean(value: string) {
  return value
    .replace(/[ًٌٍَُِْـ]/g, '')
    .replace(/^(?:محافظة|مدينة)\s+/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Keeps city labels consistent across manual records, map results, and public shares. */
export function canonicalSaudiCity(value?: string | null): string {
  const city = clean(value ?? '');
  if (!city) return '';
  if (riyadhMetroAliases.has(city.toLowerCase())) return 'الرياض';
  return aliases[city] ?? city;
}

/** Nominatim sometimes returns a municipality or district instead of the city. */
export function cityFromReverseAddress(address?: ReverseAddress | null): string {
  if (!address) return '';
  const candidates = [
    address.city,
    address.town,
    address.village,
    address.municipality,
    address.state_district,
    address.county,
  ];
  for (const candidate of candidates) {
    if (typeof candidate !== 'string' || !candidate.trim()) continue;
    const city = canonicalSaudiCity(candidate);
    if (city) return city;
  }
  return '';
}

/** A reverse-geocode district is only used to fill an empty field; text always wins. */
export function districtFromReverseAddress(address?: ReverseAddress | null): string {
  if (!address) return '';
  const candidates = [address.neighbourhood, address.suburb, address.quarter, address.city_district];
  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue;
    const district = clean(candidate).replace(/^حي\s+/, '');
    if (district) return district;
  }
  return '';
}
