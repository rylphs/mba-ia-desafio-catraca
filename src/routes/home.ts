import type { FastifyInstance } from 'fastify';
import type { Db } from '../db/database.js';

/** Showcase (vitrine). F01 renders the shell; F02 fills it with published events. */
export function registerHomeRoutes(app: FastifyInstance, _db: Db): void {
  app.get('/', async (_request, reply) => {
    return reply.viewAsync('home.ejs', { title: 'Vitrine', events: [] });
  });
}
