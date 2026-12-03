import { loadConfig } from './config.js';
import { createDb } from './db/database.js';
import { buildApp } from './app.js';

const config = loadConfig();
const db = createDb(config.DATABASE_URL);
const app = await buildApp({ db, config, logger: true });

const shutdown = async (signal: string): Promise<void> => {
  app.log.info(`received ${signal}, shutting down`);
  await app.close();
  await db.destroy();
  process.exit(0);
};
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ host: '0.0.0.0', port: config.PORT });
