import { describe, expect, test } from 'vitest';
import { isValidPartnerKey } from '../../src/partner/auth.js';
import { parsePurchaseBody } from '../../src/partner/schemas.js';

describe('isValidPartnerKey', () => {
  test('only the exact key is valid', () => {
    expect(isValidPartnerKey('catraca-partner-key', 'catraca-partner-key')).toBe(true);
    expect(isValidPartnerKey('catraca-partner-keY', 'catraca-partner-key')).toBe(false);
    expect(isValidPartnerKey('curta', 'catraca-partner-key')).toBe(false);
    expect(isValidPartnerKey('', 'catraca-partner-key')).toBe(false);
    expect(isValidPartnerKey(undefined, 'catraca-partner-key')).toBe(false);
    expect(isValidPartnerKey(['catraca-partner-key', 'x'], 'catraca-partner-key')).toBe(false);
  });
});

describe('parsePurchaseBody', () => {
  const ok = (v: unknown) => parsePurchaseBody(JSON.stringify(v));

  test('valid body is normalized', () => {
    expect(ok({ buyerEmail: '  Ana@Example.com ', cardNumber: '4000 0000 0000 0001', extra: 1 })).toEqual({
      ok: true,
      data: { buyerEmail: 'ana@example.com', cardNumber: '4000000000000001' },
    });
  });

  test.each([
    ['missing buyerEmail', { cardNumber: '4000000000000001' }],
    ['malformed e-mail', { buyerEmail: 'ana@', cardNumber: '4000000000000001' }],
    ['short card', { buyerEmail: 'ana@example.com', cardNumber: '123' }],
    ['numeric card', { buyerEmail: 'ana@example.com', cardNumber: 4000000000000001 }],
    ['card with letters', { buyerEmail: 'ana@example.com', cardNumber: '40000000000000ab' }],
    ['missing card', { buyerEmail: 'ana@example.com' }],
    ['array', [{ buyerEmail: 'ana@example.com', cardNumber: '4000000000000001' }]],
    ['null', null],
  ])('%s is invalid', (_name, value) => {
    expect(ok(value)).toEqual({ ok: false });
  });

  test('non-JSON and missing bodies are invalid', () => {
    expect(parsePurchaseBody('isto não é json')).toEqual({ ok: false });
    expect(parsePurchaseBody('')).toEqual({ ok: false });
    expect(parsePurchaseBody(undefined)).toEqual({ ok: false });
  });
});
