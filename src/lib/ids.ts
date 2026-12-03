import { randomBytes } from 'node:crypto';

const ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';

/** Random lowercase base32-like string of the given length. */
export function randomToken(length: number, alphabet = ALPHABET): string {
  const bytes = randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) out += alphabet[bytes[i]! % alphabet.length];
  return out;
}

/** Prefixed text id, e.g. newId('usr') -> "usr_k3f9q2m7xw4a". */
export function newId(prefix: string): string {
  return `${prefix}_${randomToken(12)}`;
}
