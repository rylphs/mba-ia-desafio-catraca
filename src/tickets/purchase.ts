import { sql, type Selectable } from 'kysely';
import type { Db } from '../db/database.js';
import { withTransaction } from '../db/database.js';
import type { SaleChannel, TicketsTable } from '../db/schema.js';
import { newId } from '../lib/ids.js';
import { newTicketCode } from './codes.js';
import { decideGatewayResponse, isValidCardNumber, normalizeCardNumber } from './gateway.js';

export type TicketRow = Selectable<TicketsTable>;

export const PURCHASE_MESSAGES = {
  received: 'Compra recebida! Aguardando confirmação do pagamento.',
  invalidCard: 'Número do cartão inválido',
  soldOut: 'Ingressos esgotados',
  unavailable: 'Evento não disponível',
  participantsOnly: 'Apenas participantes podem comprar ingressos',
} as const;

/** A participant account (showcase) or a buyer e-mail (partner API, F04). */
export type Buyer = { userId: string } | { email: string };

export interface PurchaseInput {
  eventId: string;
  buyer: Buyer;
  channel: SaleChannel;
  cardNumber: unknown;
}

export interface PurchaseOptions {
  /** GATEWAY_DELAY_SCALE from the config. */
  delayScale: number;
  random?: () => number;
}

export type PurchaseFailure = 'invalid_card' | 'sold_out' | 'event_not_available';
export type PurchaseResult = { ok: true; ticket: TicketRow } | { ok: false; reason: PurchaseFailure };

const CODE_ATTEMPTS = 5;

/**
 * The single purchase path (showcase and partner API). One ticket per purchase (R06).
 *
 * In one transaction: the conditional UPDATE occupies the seat only while
 * `occupied_seats < capacity` and the event is published (R07 — Postgres serializes the
 * writes on the event row, so concurrent purchases can never exceed the capacity); the
 * ticket is inserted as `pending` with the current price (R03) and a unique code (R09);
 * the gateway response is scheduled and persisted. Nothing waits for the gateway (R06).
 */
export async function purchaseTicket(db: Db, input: PurchaseInput, opts: PurchaseOptions): Promise<PurchaseResult> {
  const card = normalizeCardNumber(input.cardNumber);
  if (!isValidCardNumber(card)) return { ok: false, reason: 'invalid_card' };
  const gateway = decideGatewayResponse(card, opts.delayScale, opts.random);

  return withTransaction(db, async (trx): Promise<PurchaseResult> => {
    const seat = await trx
      .updateTable('events')
      .set((eb) => ({ occupied_seats: eb('occupied_seats', '+', 1) }))
      .where('id', '=', input.eventId)
      .where('status', '=', 'published')
      .whereRef('occupied_seats', '<', 'capacity')
      .returning(['price_cents'])
      .executeTakeFirst();

    if (!seat) {
      const event = await trx.selectFrom('events').select('status').where('id', '=', input.eventId).executeTakeFirst();
      return { ok: false, reason: event?.status === 'published' ? 'sold_out' : 'event_not_available' };
    }

    let ticket: TicketRow | undefined;
    for (let attempt = 0; attempt < CODE_ATTEMPTS && !ticket; attempt++) {
      ticket = await trx
        .insertInto('tickets')
        .values({
          id: newId('tkt'),
          code: newTicketCode(),
          event_id: input.eventId,
          buyer_user_id: 'userId' in input.buyer ? input.buyer.userId : null,
          buyer_email: 'email' in input.buyer ? input.buyer.email : null,
          channel: input.channel,
          price_paid_cents: seat.price_cents,
        })
        .onConflict((oc) => oc.column('code').doNothing())
        .returningAll()
        .executeTakeFirst();
    }
    if (!ticket) throw new Error('could not generate a unique ticket code');

    await trx
      .insertInto('payment_attempts')
      .values({
        id: newId('pay'),
        ticket_id: ticket.id,
        card_last4: card.slice(-4),
        outcome: gateway.outcome,
        due_at: sql<Date>`now() + ${gateway.delayMs} * interval '1 millisecond'`,
      })
      .execute();

    return { ok: true, ticket };
  });
}
