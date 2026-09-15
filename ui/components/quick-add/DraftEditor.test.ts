import { describe, expect, it } from 'vitest';
import { autoTitle } from './DraftEditor';

describe('autoTitle', () => {
  it('uses a named scheme instead of calling it a neighborhood', () => {
    expect(autoTitle({
      kind: 'offer',
      status: 'for_sale',
      propertyType: 'land',
      district: 'الخير',
      city: 'الرياض',
      fields: { locationKind: 'scheme' },
    })).toBe('أرض للبيع في مخطط الخير');
  });

  it('removes copied share-card separators from generated titles', () => {
    expect(autoTitle({
      kind: 'offer',
      status: 'for_sale',
      propertyType: 'land',
      district: 'الخير —',
      city: 'الرياض',
      fields: {},
    })).toBe('أرض للبيع في حي الخير');
  });
});
