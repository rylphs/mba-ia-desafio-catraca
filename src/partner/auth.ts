import { timingSafeEqual } from 'node:crypto';

/**
 * True when the X-Api-Key header equals the partner key. Constant-time comparison;
 * a missing, repeated or differently sized header is invalid.
 */
export function isValidPartnerKey(header: string | string[] | undefined, expected: string): boolean {
  if (typeof header !== 'string') return false;
  const given = Buffer.from(header, 'utf8');
  const wanted = Buffer.from(expected, 'utf8');
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}
