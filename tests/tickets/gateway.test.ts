import { describe, expect, test } from 'vitest';
import { decideGatewayResponse, isValidCardNumber, normalizeCardNumber } from '../../src/tickets/gateway.js';

const card = (end: string) => `400000000000${end}`;

describe('simulated gateway (R08)', () => {
  test('gateway follows the card table', () => {
    expect(decideGatewayResponse(card('0001'), 1).outcome).toBe('approved');
    expect(decideGatewayResponse(card('0002'), 1).outcome).toBe('declined');
    expect(decideGatewayResponse(card('0003'), 1).outcome).toBe('approved');
    expect(decideGatewayResponse(card('0004'), 1).outcome).toBe('declined');
    expect(decideGatewayResponse(card('9999'), 1).outcome).toBe('declined');
  });

  test('delays fall in the bands at scale 1', () => {
    for (let i = 0; i < 1000; i++) {
      for (const end of ['0001', '0002', '7777']) {
        const { delayMs } = decideGatewayResponse(card(end), 1);
        expect(delayMs).toBeGreaterThanOrEqual(2000);
        expect(delayMs).toBeLessThanOrEqual(5000);
      }
      for (const end of ['0003', '0004']) {
        const { delayMs } = decideGatewayResponse(card(end), 1);
        expect(delayMs).toBeGreaterThanOrEqual(30000);
        expect(delayMs).toBeLessThanOrEqual(40000);
      }
    }
    expect(decideGatewayResponse(card('0001'), 1, () => 0).delayMs).toBe(2000);
    expect(decideGatewayResponse(card('0001'), 1, () => 0.9999).delayMs).toBe(5000);
    expect(decideGatewayResponse(card('0003'), 1, () => 0).delayMs).toBe(30000);
    expect(decideGatewayResponse(card('0004'), 1, () => 0.9999).delayMs).toBe(39999);
  });

  test('delays are scaled in tests', () => {
    expect(decideGatewayResponse(card('0001'), 0.01, () => 0).delayMs).toBe(20);
    expect(decideGatewayResponse(card('0002'), 0.01, () => 0.9999).delayMs).toBe(50);
    expect(decideGatewayResponse(card('0003'), 0.01, () => 0).delayMs).toBe(300);
    expect(decideGatewayResponse(card('0004'), 0.01, () => 0.9999).delayMs).toBe(400);
  });

  test('card must have 16 digits', () => {
    expect(isValidCardNumber('4000000000000001')).toBe(true);
    for (const bad of ['', '123', '40000000000000011', '400000000000000', '4000-0000-0000-0001', 'abcdabcdabcdabcd']) {
      expect(isValidCardNumber(normalizeCardNumber(bad))).toBe(false);
    }
    expect(normalizeCardNumber('4000 0000 0000 0001')).toBe('4000000000000001');
    expect(normalizeCardNumber(undefined)).toBe('');
  });
});
