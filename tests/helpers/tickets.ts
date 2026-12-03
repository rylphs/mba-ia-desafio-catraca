import type { FastifyInstance } from 'fastify';
import type { Db } from '../../src/db/database.js';
import { purchaseTicket, type PurchaseResult } from '../../src/tickets/purchase.js';
import { processDuePayments } from '../../src/tickets/worker.js';
import { getTestDb } from './app.js';

export const CARDS = {
  approveFast: '4000000000000001',
  declineFast: '4000000000000002',
  approveSlow: '4000000000000003',
  declineSlow: '4000000000000004',
  otherEnding: '4000000000000005',
} as const;

/** Applies every scheduled gateway response, as if an hour had passed. */
export function resolveAllDue(db: Db = getTestDb()): Promise<number> {
  return processDuePayments(db, { now: new Date(Date.now() + 3_600_000), limit: 10_000 });
}

/** Showcase purchase through the service (real delays are irrelevant: tests resolve with resolveAllDue). */
export function buyAs(userId: string, eventId: string, cardNumber: string = CARDS.approveFast, db: Db = getTestDb()): Promise<PurchaseResult> {
  return purchaseTicket(db, { eventId, buyer: { userId }, channel: 'showcase', cardNumber }, { delayScale: 1 });
}

/** Showcase purchase through HTTP. */
export function buyTicket(app: FastifyInstance, cookie: string | undefined, eventId: string, cardNumber: string = CARDS.approveFast) {
  return app.inject({
    method: 'POST',
    url: `/events/${eventId}/purchase`,
    headers: cookie ? { cookie } : {},
    payload: { cardNumber },
  });
}
