import { beforeEach, describe, expect, test } from 'vitest';
import { getTestDb, resetDb } from '../helpers/app.js';
import { runSeed, SEED_ACCOUNTS, SEED_PASSWORD } from '../../src/seed/seed.js';
import { verifyPassword } from '../../src/auth/passwords.js';

describe('seed', () => {
  beforeEach(() => resetDb());

  test('seed is idempotent', async () => {
    const db = getTestDb();
    await runSeed(db);
    await expect(runSeed(db)).resolves.toBe(3);

    const rows = await db
      .selectFrom('users')
      .selectAll()
      .where('email', 'in', SEED_ACCOUNTS.map((a) => a.email))
      .orderBy('email')
      .execute();
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => [r.email, r.role])).toEqual([
      ['org.a@catraca.dev', 'organizer'],
      ['org.b@catraca.dev', 'organizer'],
      ['participante@catraca.dev', 'participant'],
    ]);
    for (const row of rows) {
      expect(await verifyPassword(SEED_PASSWORD, row.password_hash)).toBe(true);
    }
  });

  test('seed restores a tampered seed account', async () => {
    const db = getTestDb();
    await runSeed(db);
    await db.updateTable('users').set({ role: 'participant', name: 'X' }).where('email', '=', 'org.a@catraca.dev').execute();
    await runSeed(db);
    const row = await db.selectFrom('users').selectAll().where('email', '=', 'org.a@catraca.dev').executeTakeFirstOrThrow();
    expect(row.role).toBe('organizer');
    expect(row.name).toBe('Organizadora A');
  });
});
