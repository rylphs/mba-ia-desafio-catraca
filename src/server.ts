import { loadConfig } from './config.js';
import { createDb } from './db/database.js';
import { buildApp } from './app.js';
import { startGatewayWorker } from './tickets/worker.js';

const config = loadConfig();
const db = createDb(config.DATABASE_URL);
const app = await buildApp({ db, config, logger: true });
const worker = { stop: async (): Promise<void> => {} };

const shutdown = async (signal: string): Promise<void> => {
  app.log.info(`received ${signal}, shutting down`);
  await worker.stop();
  await app.close();
  await db.destroy();
  process.exit(0);
};
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ host: '0.0.0.0', port: config.PORT });
// Applies the simulated gateway responses (R08). Started here, not in buildApp, so tests control it.
worker.stop = startGatewayWorker(db, app.log);
app.log.info({ delayScale: config.GATEWAY_DELAY_SCALE }, 'gateway worker started');
