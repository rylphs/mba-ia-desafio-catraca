import { pathToFileURL } from 'node:url';
import { Migrator } from 'kysely/migration';
import { loadConfig } from '../config.js';
import { createDb, type Db } from './database.js';
import { migrations } from './migrations/index.js';

export async function runMigrations(db: Db): Promise<void> {
  const migrator = new Migrator({
    db,
    provider: { getMigrations: async () => migrations },
  });
  const { error, results } = await migrator.migrateToLatest();
  for (const it of results ?? []) {
    if (it.status === 'Success') console.log(`migration "${it.migrationName}" applied`);
    else if (it.status === 'Error') console.error(`migration "${it.migrationName}" failed`);
  }
  if (error) throw error instanceof Error ? error : new Error(String(error));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const db = createDb(loadConfig().DATABASE_URL);
  try {
    await runMigrations(db);
    console.log('migrations: up to date');
  } catch (err) {
    console.error('migrations: failed', err);
    process.exitCode = 1;
  } finally {
    await db.destroy();
  }
}
