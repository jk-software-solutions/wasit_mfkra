import { describe, expect, it } from 'vitest';
import { canonicalSaudiCity, cityFromReverseAddress, districtFromReverseAddress } from './saudi-locations';

describe('Saudi city normalization', () => {
  it('groups Riyadh municipalities under Riyadh', () => {
    expect(canonicalSaudiCity('بلدية المعذر')).toBe('الرياض');
    expect(canonicalSaudiCity('الدرعية')).toBe('الرياض');
    expect(canonicalSaudiCity('Riyadh')).toBe('الرياض');
    expect(canonicalSaudiCity('االرياض')).toBe('الرياض');
    expect(canonicalSaudiCity('Riyadh Region')).toBe('الرياض');
  });

  it('uses a city result before a municipality but normalizes both', () => {
    expect(cityFromReverseAddress({ city: 'الدرعية', municipality: 'بلدية المعذر' })).toBe('الرياض');
    expect(cityFromReverseAddress({ municipality: 'بلدية المعذر' })).toBe('الرياض');
  });

  it('preserves other Saudi cities with spelling normalization', () => {
    expect(canonicalSaudiCity('جده')).toBe('جدة');
    expect(canonicalSaudiCity('الدمام')).toBe('الدمام');
  });

  it('reads a neighborhood without mistaking a municipality for a district', () => {
    expect(districtFromReverseAddress({ neighbourhood: 'حي الملقا', municipality: 'بلدية المعذر' })).toBe('الملقا');
  });
});
