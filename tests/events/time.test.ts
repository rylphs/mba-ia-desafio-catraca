import { describe, expect, test } from 'vitest';
import { parseLocalDateTime, toIsoWithOffset, toLocalInputValue } from '../../src/events/time.js';

describe('event time zone (America/Sao_Paulo, fixed -03:00)', () => {
  test('parseLocalDateTime uses -03:00', () => {
    const d = parseLocalDateTime('2026-12-05T21:00');
    expect(d?.toISOString()).toBe('2026-12-06T00:00:00.000Z');
    expect(toIsoWithOffset(d!)).toBe('2026-12-05T21:00:00-03:00');
    expect(toLocalInputValue(d!)).toBe('2026-12-05T21:00');
  });

  test('rejects malformed and impossible values', () => {
    for (const v of ['', 'amanhã', '2026-12-05', '2026-12-05 21:00', '2026-02-30T10:00', '2026-12-05T25:00']) {
      expect(parseLocalDateTime(v)).toBeNull();
    }
  });
});
