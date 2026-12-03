import { parseLocalDateTime } from './time.js';

export const EVENT_MESSAGES = {
  required: 'Campo obrigatório',
  nameTooLong: 'O nome deve ter no máximo 120 caracteres',
  venueTooLong: 'O local deve ter no máximo 200 caracteres',
  invalidDate: 'Data e hora inválidas',
  pastDate: 'A data de início precisa estar no futuro',
  invalidCapacity: 'A lotação deve ser um número inteiro maior ou igual a 1',
  capacityTooHigh: 'A lotação máxima é 100000',
  invalidPrice: 'O preço deve ser maior que zero',
  priceTooHigh: 'O preço máximo é R$ 100.000,00',
} as const;

export const MAX_CAPACITY = 100_000;
export const MAX_PRICE_CENTS = 10_000_000;

/** Raw form values, echoed back into the form when validation fails. */
export interface EventFormValues {
  name: string;
  startsAt: string;
  venue: string;
  capacity: string;
  price: string;
}

export interface EventFormData {
  name: string;
  startsAt: Date;
  venue: string;
  capacity: number;
  priceCents: number;
}

export type EventFormResult =
  | { ok: true; data: EventFormData; values: EventFormValues }
  | { ok: false; errors: string[]; values: EventFormValues };

const PRICE_RE = /^\d{1,6}([.,]\d{1,2})?$/;

/** `100`, `100,00`, `100.5` → cents, without floating point. Null when the format is not accepted. */
export function parsePriceToCents(raw: string): number | null {
  const value = raw.trim();
  if (!PRICE_RE.test(value)) return null;
  const [whole = '0', fraction = ''] = value.split(/[.,]/);
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

/** Validates the create/edit form (R01). Collects every error, in field order. */
export function parseEventForm(body: Record<string, unknown> | undefined, now: Date = new Date()): EventFormResult {
  const values: EventFormValues = {
    name: str(body?.name),
    startsAt: str(body?.startsAt),
    venue: str(body?.venue),
    capacity: str(body?.capacity),
    price: str(body?.price),
  };
  const errors: string[] = [];

  const name = values.name.trim();
  if (!name) errors.push(EVENT_MESSAGES.required);
  else if (name.length > 120) errors.push(EVENT_MESSAGES.nameTooLong);

  const startsAt = parseLocalDateTime(values.startsAt);
  if (!startsAt) errors.push(EVENT_MESSAGES.invalidDate);
  else if (startsAt.getTime() <= now.getTime()) errors.push(EVENT_MESSAGES.pastDate);

  const venue = values.venue.trim();
  if (!venue) errors.push(EVENT_MESSAGES.required);
  else if (venue.length > 200) errors.push(EVENT_MESSAGES.venueTooLong);

  const capacityRaw = values.capacity.trim();
  const capacity = /^\d+$/.test(capacityRaw) ? Number(capacityRaw) : NaN;
  if (!Number.isSafeInteger(capacity) || capacity < 1) errors.push(EVENT_MESSAGES.invalidCapacity);
  else if (capacity > MAX_CAPACITY) errors.push(EVENT_MESSAGES.capacityTooHigh);

  const priceCents = parsePriceToCents(values.price);
  if (priceCents === null || priceCents <= 0) errors.push(EVENT_MESSAGES.invalidPrice);
  else if (priceCents > MAX_PRICE_CENTS) errors.push(EVENT_MESSAGES.priceTooHigh);

  if (errors.length > 0 || !startsAt || priceCents === null) return { ok: false, errors, values };
  return { ok: true, data: { name, startsAt, venue, capacity, priceCents }, values };
}
