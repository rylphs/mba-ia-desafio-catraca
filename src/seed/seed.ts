import { pathToFileURL } from 'node:url';
import { loadConfig } from '../config.js';
import { createDb, type Db } from '../db/database.js';
import type { Role } from '../db/schema.js';
import { hashPassword } from '../auth/passwords.js';

export const SEED_PASSWORD = 'catraca123';

export const SEED_ACCOUNTS: ReadonlyArray<{ id: string; name: string; email: string; role: Role }> = [
  { id: 'usr_seedorga001', name: 'Organizadora A', email: 'org.a@catraca.dev', role: 'organizer' },
  { id: 'usr_seedorgb001', name: 'Organizador B', email: 'org.b@catraca.dev', role: 'organizer' },
  { id: 'usr_seedpart001', name: 'Participante Seed', email: 'participante@catraca.dev', role: 'participant' },
];

/** Idempotent: upserts the seed accounts by e-mail. Safe to run on every start. */
export async function runSeed(db: Db): Promise<number> {
  for (const account of SEED_ACCOUNTS) {
    const password_hash = await hashPassword(SEED_PASSWORD);
    await db
      .insertInto('users')
      .values({ ...account, password_hash })
      .onConflict((oc) =>
        oc.column('email').doUpdateSet({ name: account.name, role: account.role, password_hash }),
      )
      .execute();
  }
  return SEED_ACCOUNTS.length;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const db = createDb(loadConfig().DATABASE_URL);
  try {
    const n = await runSeed(db);
    console.log(`seed: ${n} accounts upserted`);
  } catch (err) {
    console.error('seed: failed', err);
    process.exitCode = 1;
  } finally {
    await db.destroy();
  }
}
