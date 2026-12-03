import { beforeAll, describe, expect, test } from 'vitest';
import { createUser, getTestDb, resetDb } from '../helpers/app.js';
import { createEvent } from '../helpers/events.js';
import { buyAs } from '../helpers/tickets.js';

const db = getTestDb();
const ROUNDS = 20;
const BURST = 30;
const CAPACITY = 5;

describe('R07 under concurrency', () => {
  let organizerId: string;
  let buyerIds: string[];
  beforeAll(async () => {
    await resetDb();
    organizerId = (await createUser({ role: 'organizer' })).id;
    buyerIds = await Promise.all(Array.from({ length: 3 }, async () => (await createUser({ role: 'participant' })).id));
  });

  test(`${BURST} concurrent purchases on ${CAPACITY} seats, ${ROUNDS} rounds`, async () => {
    for (let round = 1; round <= ROUNDS; round++) {
      const e = await createEvent({ organizerId, capacity: CAPACITY, name: `Rajada ${round}` });
      const results = await Promise.all(
        Array.from({ length: BURST }, (_, i) => buyAs(buyerIds[i % buyerIds.length]!, e.id)),
      );
      const ok = results.filter((r) => r.ok).length;
      const soldOut = results.filter((r) => !r.ok && r.reason === 'sold_out').length;
      const row = await db.selectFrom('events').select('occupied_seats').where('id', '=', e.id).executeTakeFirstOrThrow();
      const live = await db
        .selectFrom('tickets')
        .select((eb) => eb.fn.countAll<string>().as('n'))
        .where('event_id', '=', e.id)
        .where('status', 'in', ['pending', 'confirmed'])
        .executeTakeFirstOrThrow();
      console.log(`R07 burst round ${round}/${ROUNDS}: ${ok} ok, ${soldOut} sold_out`);
      expect(ok).toBe(CAPACITY);
      expect(soldOut).toBe(BURST - CAPACITY);
      expect(row.occupied_seats).toBe(CAPACITY);
      expect(Number(live.n)).toBe(CAPACITY);
    }
  }, 60_000);
});
