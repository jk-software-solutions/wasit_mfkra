import { describe, expect, it } from 'vitest';
import { formatInputNumber, parseInputNumber } from './format';

describe('input number formatting', () => {
  it('accepts large real-estate prices while typing grouped values', () => {
    expect(parseInputNumber('1.350.000')).toBe(1_350_000);
    expect(parseInputNumber('1,350,000')).toBe(1_350_000);
    expect(parseInputNumber('1.3500')).toBe(13_500);
  });

  it('keeps decimal areas and meter prices usable', () => {
    expect(parseInputNumber('780.2')).toBe(780.2);
    expect(parseInputNumber('780,25')).toBe(780.25);
  });

  it('formats stored values with readable thousand separators', () => {
    expect(formatInputNumber(1_350_000)).toBe('1.350.000');
  });
});
