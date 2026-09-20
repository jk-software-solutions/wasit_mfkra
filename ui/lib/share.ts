import type { Listing, Profile, ShareOptions } from '@/ui/types';
import { PROPERTY_TYPE_LABELS, statusLabel } from '@/ui/types';
import { fmtMoney } from './format';
import { summaryChips } from './fieldDefs';

const TYPE_EMOJI: Record<string, string> = {
  land: '🗺️',
  villa: '🏡',
  apartment: '🏢',
  building: '🏬',
  block: '🧱',
  warehouse: '🏭',
  rest_house: '🏝️',
  office: '🏢',
  shop: '🏪',
  farm: '🌴',
  tower: '🏙️',
  other: '🏪',
};

export const DEFAULT_SHARE_TEMPLATE = [
  '{نوع العقار} {الحالة} — {الحي} {المدينة}',
  '━━━━━━━━━━━━━━',
  '📐 {المساحة}',
  '💰 {السعر}',
  '📝 {الملاحظات}',
  '━━━━━━━━━━━━━━',
  '📞 الوسيط: {اسم الوسيط} — {جوال الوسيط}',
  '🪪 رخصة فال: {رخصة فال}',
].join('\n');

export const DEFAULT_REFRESH_TEMPLATE = [
  'السلام عليكم {اسم العميل} 👋',
  'معك {اسم الوسيط} — الوسيط العقاري.',
  'أرغب بتحديث بيانات الإعلان التالي لدي في المفكرة:',
  '📌 {العقار}',
  'هل ما زال {حالة العقار}؟ وهل هناك تحديث على السعر؟',
  'شاكر لك تعاونك 🌹',
].join('\n');

function cleanTemplateOutput(value: string): string {
  return value
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line, index, lines) => line.trim() || (index > 0 && lines[index - 1]?.trim()))
    .join('\n')
    .trim();
}

function renderTemplate(template: string, tokens: Record<string, string>): string {
  return cleanTemplateOutput(template.split('\n').map((line) => {
    const keys = [...line.matchAll(/\{([^{}]+)\}/g)].map((match) => match[1].trim());
    if (keys.length > 0 && keys.every((key) => !(tokens[key] ?? '').trim())) return '';
    return line.replace(/\{([^{}]+)\}/g, (full, key: string) => tokens[key.trim()] ?? full);
  }).join('\n'));
}

function selectedPrice(listing: Listing, opts: ShareOptions): string {
  if (!opts.showPrice) return '';
  const amount = opts.showBidInstead ? listing.priceBid ?? listing.priceAsk : listing.priceAsk ?? listing.priceBid;
  return amount ? fmtMoney(amount) : '';
}

function shareTemplateTokens(listing: Listing, opts: ShareOptions, profile: Profile): Record<string, string> {
  const typeLabel = listing.fields.customPropertyType ? String(listing.fields.customPropertyType) : PROPERTY_TYPE_LABELS[listing.propertyType];
  const district = listing.district ? `حي ${listing.district}` : '';
  const mapUrl = opts.includeMap && listing.lat !== undefined && listing.lng !== undefined ? `https://www.google.com/maps?q=${listing.lat},${listing.lng}` : '';
  return {
    'العنوان': listing.title,
    'نوع العقار': typeLabel,
    'الحالة': statusLabel(listing.kind, listing.status),
    'المدينة': listing.city,
    'الحي': district,
    'السعر': selectedPrice(listing, opts),
    'السوم': opts.showPrice && listing.priceBid ? fmtMoney(listing.priceBid) : '',
    'المساحة': opts.includeArea && listing.fields.area ? `${listing.fields.area} م²` : '',
    'الملاحظات': opts.includeNotes !== false ? listing.notes ?? '' : '',
    'رابط الخريطة': mapUrl,
    'اسم الوسيط': opts.showBrokerNumber ? profile.name : '',
    'جوال الوسيط': opts.showBrokerNumber ? profile.phone : '',
    'رخصة فال': opts.showBrokerNumber ? profile.falLicense : '',
  };
}

/** Build the formatted Arabic marketing message for WhatsApp / X */
export function buildShareMessage(listing: Listing, opts: ShareOptions, profile: Profile): string {
  const customTemplate = (profile.shareTemplate?.trim() || DEFAULT_SHARE_TEMPLATE).trim();
  if (customTemplate) return renderTemplate(customTemplate, shareTemplateTokens(listing, opts, profile));

  const emoji = TYPE_EMOJI[listing.propertyType] ?? '🏠';
  const typeLabel = PROPERTY_TYPE_LABELS[listing.propertyType];
  const status = statusLabel(listing.kind, listing.status);
  const lines: string[] = [];

  lines.push(`${emoji} ${typeLabel} ${status} — ${listing.district ? `حي ${listing.district}` : listing.city}`);
  lines.push('━━━━━━━━━━━━━━');

  const chips = summaryChips(listing.propertyType, listing.fields).filter((chip) => opts.includeArea || !chip.includes('م²'));
  if (chips.length > 0) lines.push(`📐 ${chips.join(' • ')}`);

  if (opts.showPrice) {
    if (opts.showBidInstead && listing.priceBid) {
      lines.push(`💰 السوم واصل: ${fmtMoney(listing.priceBid)}`);
    } else if (listing.priceAsk) {
      lines.push(`💰 الحد: ${fmtMoney(listing.priceAsk)}`);
    } else if (listing.priceBid) {
      lines.push(`💰 السوم: ${fmtMoney(listing.priceBid)}`);
    }
  }

  if (opts.includeNotes !== false && listing.notes) lines.push(`📝 ${listing.notes}`);
  if (opts.includeMap && listing.lat !== undefined && listing.lng !== undefined) lines.push(`📍 الموقع: https://www.google.com/maps?q=${listing.lat},${listing.lng}`);
  lines.push('━━━━━━━━━━━━━━');

  if (opts.showBrokerNumber) {
    lines.push(`📞 الوسيط: ${profile.name} — ${profile.phone}`);
    lines.push(`🪪 رخصة فال: ${profile.falLicense}`);
  }

  return lines.join('\n');
}

export function xShareUrl(message: string): string {
  return `https://twitter.com/intent/tweet?text=${encodeURIComponent(message)}`;
}

/** Pre-written WhatsApp message asking the owner/client for a listing refresh */
export function buildRefreshMessage(listing: Listing, profile: Profile): string {
  const who = listing.kind === 'offer' ? listing.ownerName : listing.clientName;
  const customTemplate = (profile.refreshTemplate?.trim() || DEFAULT_REFRESH_TEMPLATE).trim();
  if (customTemplate) {
    return renderTemplate(customTemplate, {
      'اسم العميل': who ?? '',
      'العقار': listing.title,
      'اسم الوسيط': profile.name,
      'جوال الوسيط': profile.phone,
      'حالة العقار': listing.kind === 'offer' ? 'العقار متاحاً' : 'الطلب قائماً',
      'الحالة': statusLabel(listing.kind, listing.status),
      'السعر': listing.priceAsk ? fmtMoney(listing.priceAsk) : '',
      'السوم': listing.priceBid ? fmtMoney(listing.priceBid) : '',
      'المدينة': listing.city,
      'الحي': listing.district,
    });
  }
  return [
    `السلام عليكم ${who ?? ''} 👋`,
    `معك ${profile.name} — الوسيط العقاري.`,
    `أرغب بتحديث بيانات الإعلان التالي لدي في المفكرة:`,
    `📌 ${listing.title}`,
    `هل ما زال ${listing.kind === 'offer' ? 'العقار متاحاً' : 'الطلب قائماً'}؟ وهل هناك تحديث على السعر؟`,
    `شاكر لك تعاونك 🌹`,
  ].join('\n');
}
