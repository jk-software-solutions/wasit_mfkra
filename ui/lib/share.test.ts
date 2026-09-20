import { describe, expect, it } from 'vitest';
import type { Listing, Profile } from '@/ui/types';
import { buildRefreshMessage, buildShareMessage } from './share';

const profile: Profile = {
  name: 'وسيط الاختبار', email: 'test@example.com', role: 'broker', timezone: 'Asia/Riyadh', falLicense: '123', tier: 'وسيط نشط', phone: '966500000000', city: 'الرياض', referralCode: 'TEST', apiKeys: {},
  shareTemplate: 'عرض {نوع العقار} في {الحي} - {السعر} - {اسم الوسيط}',
  refreshTemplate: 'مرحباً {اسم العميل}، حدّث لي {العقار} — {حالة العقار}',
  defaultReminderDays: 14,
};

const listing: Listing = {
  id: 'listing-1', kind: 'offer', status: 'for_sale', propertyType: 'land', title: 'أرض اختبار', city: 'الرياض', district: 'الملقا', priceAsk: 750_000, priceMode: 'ask', fields: { area: 900 }, images: [], source: 'whatsapp', refreshIntervalDays: 14, lastRefreshedAt: '2026-09-08T00:00:00.000Z', createdAt: '2026-09-08T00:00:00.000Z', updatedAt: '2026-09-08T00:00:00.000Z', ownerName: 'أبو اختبار',
};

describe('saved broker message templates', () => {
  it('renders the approved share template for every share platform', () => {
    expect(buildShareMessage(listing, { showPrice: true, showBrokerNumber: true, showBidInstead: false, includeArea: true, includeMap: false, includeImage: false, includeQuickLink: false }, profile)).toBe('عرض أرض في حي الملقا - 750,000 ر.س - وسيط الاختبار');
  });

  it('does not leak optional fields when every share option is disabled', () => {
    const plainProfile = { ...profile, shareTemplate: undefined };
    const message = buildShareMessage({ ...listing, notes: 'ملاحظة لا يجب إرسالها' }, {
      showPrice: false,
      showBrokerNumber: false,
      showBidInstead: false,
      includeArea: false,
      includeNotes: false,
      includeMap: false,
      includeImage: false,
      includeQuickLink: false,
    }, plainProfile);

    expect(message).toContain('أرض للبيع');
    expect(message).not.toContain('750,000');
    expect(message).not.toContain('900 م²');
    expect(message).not.toContain('ملاحظة لا يجب إرسالها');
    expect(message).not.toContain('google.com');
    expect(message).not.toContain('966500000000');
    expect(message).not.toContain('💰');
    expect(message).not.toContain('📝');
    expect(message).not.toContain('📞');
  });

  it('renders the approved refresh template', () => {
    expect(buildRefreshMessage(listing, profile)).toBe('مرحباً أبو اختبار، حدّث لي أرض اختبار — العقار متاحاً');
  });
});
