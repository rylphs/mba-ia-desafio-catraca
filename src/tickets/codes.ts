import { randomToken } from '../lib/ids.js';

/** No 0/O, 1/I: easy to read aloud at the door (R09). */
export const TICKET_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const TICKET_CODE_RE = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/;

export function newTicketCode(): string {
  return randomToken(8, TICKET_CODE_ALPHABET);
}
