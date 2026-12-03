import { describe, expect, test } from 'vitest';
import { newTicketCode, TICKET_CODE_RE } from '../../src/tickets/codes.js';
import { ticketStatusLabel } from '../../src/tickets/labels.js';

describe('ticket codes and labels', () => {
  test('ticket codes use the allowed alphabet', () => {
    const codes = Array.from({ length: 1000 }, newTicketCode);
    for (const c of codes) expect(c).toMatch(TICKET_CODE_RE);
    expect(new Set(codes).size).toBeGreaterThan(990);
  });

  test('status labels follow the PRD', () => {
    expect(['pending', 'confirmed', 'declined', 'cancelled', 'refunded'].map((s) => ticketStatusLabel(s as never))).toEqual([
      'pendente', 'confirmado', 'recusado', 'cancelado', 'estornado',
    ]);
  });
});
