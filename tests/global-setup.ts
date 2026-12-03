import { loadConfig } from '../src/config.js';
import { createDb } from '../src/db/database.js';
import { runMigrations } from '../src/db/migrate.js';

/** Runs once before the whole suite: brings the test database schema up to date. */
export default async function setup(): Promise<void> {
  const db = createDb(loadConfig().DATABASE_URL);
  try {
    await runMigrations(db);
  } finally {
    await db.destroy();
  }
}
