import type { PaymentOutcome } from '../db/schema.js';

/** Simulated gateway (R08): outcome and delay band by the card's last 4 digits. */
export interface GatewayRule {
  outcome: PaymentOutcome;
  minMs: number;
  maxMs: number;
}

const FAST = { minMs: 2_000, maxMs: 5_000 };
const SLOW = { minMs: 30_000, maxMs: 40_000 };

export const GATEWAY_TABLE: Readonly<Record<string, GatewayRule>> = {
  '0001': { outcome: 'approved', ...FAST },
  '0002': { outcome: 'declined', ...FAST },
  '0003': { outcome: 'approved', ...SLOW },
  '0004': { outcome: 'declined', ...SLOW },
};
const DEFAULT_RULE: GatewayRule = { outcome: 'declined', ...FAST };

/** Removes spaces (people type cards in groups of 4). */
export function normalizeCardNumber(raw: unknown): string {
  return typeof raw === 'string' ? raw.replace(/\s+/g, '') : '';
}

/** The card must have exactly 16 digits. */
export function isValidCardNumber(card: string): boolean {
  return /^\d{16}$/.test(card);
}

export function gatewayRule(card: string): GatewayRule {
  return GATEWAY_TABLE[card.slice(-4)] ?? DEFAULT_RULE;
}

/**
 * Decides the simulated response: outcome plus a uniform random delay inside the band,
 * multiplied by GATEWAY_DELAY_SCALE.
 */
export function decideGatewayResponse(
  card: string,
  scale: number,
  random: () => number = Math.random,
): { outcome: PaymentOutcome; delayMs: number } {
  const rule = gatewayRule(card);
  const delay = rule.minMs + random() * (rule.maxMs - rule.minMs);
  return { outcome: rule.outcome, delayMs: Math.round(delay * scale) };
}
