import type { PropertyType } from '@/ui/types';

export interface FieldDef {
  key: string;
  label: string;
  input: 'number' | 'text' | 'boolean' | 'select' | 'multiselect';
  options?: string[];
  unit?: string;
  placeholder?: string;
  /** shown as sub-field when a boolean toggle is on */
  childOf?: string;
}

// الحقول المشتركة لكل الأنواع
export const COMMON_FIELDS: FieldDef[] = [
  { key: 'area', label: 'المساحة', input: 'number', unit: 'م²' },
  { key: 'bedrooms', label: 'عدد الغرف', input: 'number' },
  { key: 'bathrooms', label: 'عدد دورات المياه', input: 'number' },
  { key: 'age', label: 'عمر العقار', input: 'number', unit: 'سنة' },
  { key: 'frontages', label: 'الواجهات', input: 'multiselect', options: ['شمالية', 'جنوبية', 'شرقية', 'غربية'] },
  { key: 'lengths', label: 'الأطوال', input: 'text', placeholder: '20×30' },
  { key: 'streetWidth', label: 'عرض الشارع', input: 'number', unit: 'م' },
];

export const RENT_FIELDS: FieldDef[] = [
  { key: 'rentalDuration', label: 'مدة الإيجار', input: 'text', placeholder: 'مثال: سنوي أو شهري' },
];

export const SALE_FIELDS: FieldDef[] = [
  { key: 'meterPrice', label: 'سعر المتر', input: 'number', unit: 'ر.س' },
  { key: 'annualIncome', label: 'الدخل السنوي', input: 'number', unit: 'ر.س' },
];

const LAND: FieldDef[] = [
  { key: 'planNo', label: 'رقم المخطط', input: 'text' },
  { key: 'plotNo', label: 'رقم القطعة', input: 'text' },
];

const VILLA: FieldDef[] = [];

const APARTMENT: FieldDef[] = [
  { key: 'ownersUnion', label: 'وجود اتحاد ملاك', input: 'boolean' },
];

const BUILDING: FieldDef[] = [
  { key: 'apartmentsCount', label: 'عدد الشقق', input: 'number' },
];

const FARM: FieldDef[] = [];
const TOWER: FieldDef[] = [];
const OTHER: FieldDef[] = [];
const COMMERCIAL_UNIT: FieldDef[] = [];

export const TYPE_FIELDS: Record<PropertyType, FieldDef[]> = {
  land: LAND,
  villa: VILLA,
  apartment: APARTMENT,
  building: BUILDING,
  block: [],
  warehouse: COMMERCIAL_UNIT,
  rest_house: OTHER,
  office: COMMERCIAL_UNIT,
  shop: COMMERCIAL_UNIT,
  farm: FARM,
  floor: COMMERCIAL_UNIT,
  tower: TOWER,
  other: OTHER,
};

/** Returns only visible fields (child fields hidden unless parent toggle is on) */
export function visibleFields(
  type: PropertyType,
  values: Record<string, string | number | boolean | undefined>,
): FieldDef[] {
  return TYPE_FIELDS[type].filter((f) => !f.childOf || Boolean(values[f.childOf]));
}

/** Short chip summary for cards: top 3-4 meaningful fields */
export function summaryChips(
  _type: PropertyType,
  values: Record<string, string | number | boolean | undefined>,
): string[] {
  const chips: string[] = [];
  const fmt = (n: number) => n.toLocaleString('en-US');
  const num = (k: string) => (typeof values[k] === 'number' ? (values[k] as number) : undefined);
  const str = (k: string) => (typeof values[k] === 'string' && values[k] !== '' ? (values[k] as string) : undefined);

  const area = num('area');
  if (area) chips.push(`${fmt(area)} م²`);
  const sw = num('streetWidth');
  if (sw) chips.push(`شارع ${sw}م`);
  const age = num('age');
  if (age !== undefined) chips.push(`العمر ${age}`);
  if (str('frontages') || str('frontage')) chips.push(`واجهة ${str('frontages') ?? str('frontage')}`);
  if (str('stairType')) chips.push(`درج ${str('stairType')}`);
  if (num('floors')) chips.push(`${num('floors')} أدوار`);
  if (num('builtUpArea')) chips.push(`مسطحات ${fmt(num('builtUpArea')!)} م²`);
  if (num('parkingTotal')) chips.push(`${fmt(num('parkingTotal')!)} موقف`);
  if (num('rentalOfferAmount')) chips.push(`عرض إيجار ${fmt(num('rentalOfferAmount')!)}`);
  if (num('treesCount')) chips.push(`${fmt(num('treesCount')!)} شجرة`);
  if (values['waterWell']) chips.push('بئر ماء');
  if (num('apartmentsCount')) chips.push(`${num('apartmentsCount')} شقة`);
  if (num('shopsCount')) chips.push(`${num('shopsCount')} محل`);
  if (num('totalAnnualIncome')) chips.push(`دخل ${fmt(num('totalAnnualIncome')!)}`);
  if (str('planNo')) chips.push(`مخطط ${str('planNo')}`);
  return chips.slice(0, 4);
}
