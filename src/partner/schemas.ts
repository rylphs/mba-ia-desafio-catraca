import { z } from 'zod';
import { isValidCardNumber, normalizeCardNumber } from '../tickets/gateway.js';

const purchaseBodySchema = z.object({
  buyerEmail: z
    .string()
    .trim()
    .max(254)
    .pipe(z.email())
    .transform((email) => email.toLowerCase()),
  // Only strings: a 16-digit JSON number would lose precision.
  cardNumber: z
    .string()
    .transform((card) => normalizeCardNumber(card))
    .refine((card) => isValidCardNumber(card)),
});

export type PurchaseBody = z.infer<typeof purchaseBodySchema>;
export type ParsedPurchaseBody = { ok: true; data: PurchaseBody } | { ok: false };

/** Raw request body → validated purchase body. Not JSON, not an object or invalid fields → { ok: false }. */
export function parsePurchaseBody(raw: unknown): ParsedPurchaseBody {
  if (typeof raw !== 'string') return { ok: false };
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { ok: false };
  }
  const parsed = purchaseBodySchema.safeParse(json);
  return parsed.success ? { ok: true, data: parsed.data } : { ok: false };
}
