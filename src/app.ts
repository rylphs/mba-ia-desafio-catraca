import Fastify, { type FastifyInstance } from 'fastify';
import fastifyCookie from '@fastify/cookie';
import fastifyFormbody from '@fastify/formbody';
import fastifyView from '@fastify/view';
import ejs from 'ejs';
import type { Config } from './config.js';
import type { Db } from './db/database.js';
import { registerHealthRoutes } from './routes/health.js';
import { registerSessions } from './auth/sessions.js';
import { registerAuthRoutes } from './auth/routes.js';
import { registerFlash } from './web/flash.js';
import { fmt } from './web/format.js';
import { VIEWS_DIR } from './web/views.js';
import { createEventExtensions, type EventExtensions } from './events/extensions.js';
import { registerEventOrganizerRoutes } from './events/organizer-routes.js';
import { registerEventPublicRoutes } from './events/public-routes.js';
import { registerTicketRoutes } from './tickets/routes.js';
import { registerPartnerApi } from './partner/routes.js';
import { registerCheckInRoutes } from './checkin/routes.js';
import { registerCancellationSettlement } from './settlement/register.js';
import { registerDashboard } from './dashboard/register.js';

export interface AppDeps {
  db: Db;
  config: Config;
  logger?: boolean;
  /** Extension points of the event pages (tests may pass their own). */
  extensions?: EventExtensions;
}

export { VIEWS_DIR };

export async function buildApp({ db, config, logger = false, extensions }: AppDeps): Promise<FastifyInstance> {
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
  registerRoutes(app, db, config, extensions ?? createEventExtensions());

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

/**
 * Route registration point. Each feature adds its routes here and plugs into the
 * event pages through `ext` (sections and cancellation hooks, see src/events/extensions.ts).
 */
function registerRoutes(app: FastifyInstance, db: Db, config: Config, ext: EventExtensions): void {
  registerHealthRoutes(app, db);
  registerEventPublicRoutes(app, db, ext);
  registerAuthRoutes(app, db);
  registerEventOrganizerRoutes(app, db, ext);
  registerTicketRoutes(app, db, ext, config);
  registerPartnerApi(app, db, config);
  registerCheckInRoutes(app, db, ext);
  registerCancellationSettlement(ext);
  registerDashboard(db, ext);
}
