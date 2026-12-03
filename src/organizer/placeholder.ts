import type { FastifyInstance } from 'fastify';
import { requireOrganizer } from '../auth/guards.js';

/** Temporary organizer area. F02 replaces it with the real event list. */
export function registerOrganizerPlaceholder(app: FastifyInstance): void {
  app.get('/organizer/events', { preHandler: requireOrganizer }, async (_request, reply) => {
    return reply.viewAsync('organizer/events-placeholder.ejs', { title: 'Meus eventos' });
  });
}
