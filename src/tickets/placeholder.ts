import type { FastifyInstance } from 'fastify';
import { requireParticipant } from '../auth/guards.js';

/** Temporary "Meus ingressos". F03 replaces it with the participant's tickets. */
export function registerMyTicketsPlaceholder(app: FastifyInstance): void {
  app.get('/my-tickets', { preHandler: requireParticipant }, async (_request, reply) => {
    return reply.viewAsync('tickets/my-tickets-placeholder.ejs', { title: 'Meus ingressos' });
  });
}
