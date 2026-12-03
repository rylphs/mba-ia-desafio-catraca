import path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import fastifyCookie from '@fastify/cookie';
import fastifyFormbody from '@fastify/formbody';
import fastifyView from '@fastify/view';
import ejs from 'ejs';
import type { Config } from './config.js';
import type { Db } from './db/database.js';
import { registerHealthRoutes } from './routes/health.js';
import { registerHomeRoutes } from './routes/home.js';
import { registerSessions } from './auth/sessions.js';
import { registerAuthRoutes } from './auth/routes.js';
import { registerFlash } from './web/flash.js';
import { fmt } from './web/format.js';
import { registerOrganizerPlaceholder } from './organizer/placeholder.js';
import { registerMyTicketsPlaceholder } from './tickets/placeholder.js';

export interface AppDeps {
  db: Db;
  config: Config;
  logger?: boolean;
}

export const VIEWS_DIR = path.resolve(import.meta.dirname, '..', 'src', 'views');

export async function buildApp({ db, config, logger = false }: AppDeps): Promise<FastifyInstance> {
  const app = Fastify({ logger, trustProxy: true });

  await app.register(fastifyCookie, { secret: config.SESSION_SECRET });
  await app.register(fastifyFormbody);
  await app.register(fastifyView, {
    engine: { ejs },
    root: VIEWS_DIR,
    layout: 'layout.ejs',
    production: config.NODE_ENV === 'production',
    defaultContext: { user: null, flash: null, title: 'Catraca', fmt },
  });

  registerSessions(app, db);
  registerFlash(app);
  registerRoutes(app, db);

  app.setNotFoundHandler(async (_request, reply) => {
    return reply.code(404).viewAsync('error.ejs', { title: 'Página não encontrada', message: 'Página não encontrada' });
  });

  app.setErrorHandler(async (error, request, reply) => {
    request.log.error(error);
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    const message = status >= 500 ? 'Erro interno' : 'Requisição inválida';
    return reply.code(status).viewAsync('error.ejs', { title: message, message });
  });

  return app;
}

/** Route registration point. Each feature adds its routes here. */
function registerRoutes(app: FastifyInstance, db: Db): void {
  registerHealthRoutes(app, db);
  registerHomeRoutes(app, db);
  registerAuthRoutes(app, db);
  registerOrganizerPlaceholder(app);
  registerMyTicketsPlaceholder(app);
}
