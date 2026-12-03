import { describe, expect, test } from 'vitest';
import { EVENT_MESSAGES, parseEventForm, parsePriceToCents } from '../../src/events/validation.js';

const now = new Date('2026-12-01T12:00:00-03:00');
const valid = { name: 'Jazz no Porão', startsAt: '2027-01-10T21:00', venue: 'Bar do Zé', capacity: '2', price: '100,00' };

describe('event form validation (R01)', () => {
  test('parsePriceToCents accepts comma and dot', () => {
    expect(parsePriceToCents('100')).toBe(10000);
    expect(parsePriceToCents('100,00')).toBe(10000);
    expect(parsePriceToCents('100.00')).toBe(10000);
    expect(parsePriceToCents('100.5')).toBe(10050);
    expect(parsePriceToCents('0,01')).toBe(1);
    for (const v of ['', 'abc', '1.234,56', '10,001', '-5', '1e3']) expect(parsePriceToCents(v)).toBeNull();
  });

  test('accepts a valid form and converts values', () => {
    const r = parseEventForm(valid, now);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.data).toMatchObject({ name: 'Jazz no Porão', venue: 'Bar do Zé', capacity: 2, priceCents: 10000 });
      expect(r.data.startsAt.toISOString()).toBe('2027-01-11T00:00:00.000Z');
    }
  });

  test('accepts the minimums: capacity 1 and price 0,01', () => {
    const r = parseEventForm({ ...valid, capacity: '1', price: '0,01' }, now);
    expect(r.ok && r.data.capacity === 1 && r.data.priceCents === 1).toBe(true);
  });

  test('parseEventForm rejects invalid values', () => {
    const cases: Array<[Record<string, string>, string]> = [
      [{ capacity: '0' }, EVENT_MESSAGES.invalidCapacity],
      [{ capacity: '1.5' }, EVENT_MESSAGES.invalidCapacity],
      [{ capacity: 'abc' }, EVENT_MESSAGES.invalidCapacity],
      [{ capacity: '100001' }, EVENT_MESSAGES.capacityTooHigh],
      [{ price: '0' }, EVENT_MESSAGES.invalidPrice],
      [{ price: 'abc' }, EVENT_MESSAGES.invalidPrice],
      [{ price: '100000,01' }, EVENT_MESSAGES.priceTooHigh],
      [{ name: '   ' }, EVENT_MESSAGES.required],
      [{ name: 'x'.repeat(121) }, EVENT_MESSAGES.nameTooLong],
      [{ venue: '' }, EVENT_MESSAGES.required],
      [{ startsAt: 'ontem' }, EVENT_MESSAGES.invalidDate],
      [{ startsAt: '2026-11-30T21:00' }, EVENT_MESSAGES.pastDate],
      [{ startsAt: '2026-12-01T12:00' }, EVENT_MESSAGES.pastDate],
    ];
    for (const [override, message] of cases) {
      const r = parseEventForm({ ...valid, ...override }, now);
      expect(r.ok, JSON.stringify(override)).toBe(false);
      if (!r.ok) expect(r.errors).toEqual([message]);
    }
  });

  test('collects every error and keeps typed values', () => {
    const r = parseEventForm({ name: 'Nome digitado', startsAt: '', venue: '', capacity: '0', price: '0' }, now);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors).toHaveLength(4);
      expect(r.values.name).toBe('Nome digitado');
    }
  });
});
