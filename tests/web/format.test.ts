import { describe, expect, test } from 'vitest';
import { formatDateTime, formatMoney } from '../../src/web/format.js';

describe('format', () => {
  test('formatMoney formats BRL with plain spaces', () => {
    expect(formatMoney(35000)).toBe('R$ 350,00');
    expect(formatMoney(123456)).toBe('R$ 1.234,56');
    expect(formatMoney(0)).toBe('R$ 0,00');
    expect(formatMoney(1)).toBe('R$ 0,01');
  });

  test('formatDateTime uses Sao Paulo', () => {
    expect(formatDateTime('2026-12-05T00:00:00Z')).toBe('04/12/2026 21:00');
    expect(formatDateTime(new Date('2026-01-01T12:05:00-03:00'))).toBe('01/01/2026 12:05');
  });
});
