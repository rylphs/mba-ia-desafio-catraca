import type { FastifyReply, FastifyRequest } from 'fastify';

/** preHandler: only organizers. Visitor -> /login; anyone else -> 403. */
export async function requireOrganizer(request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply | void> {
  if (!request.user) return reply.redirect('/login');
  if (request.user.role !== 'organizer') {
    return reply.code(403).view('error.ejs', {
      title: 'Acesso restrito',
      message: 'Acesso restrito a organizadores',
    });
  }
}

/** preHandler: only participants. Visitor -> /login; anyone else -> 403. */
export async function requireParticipant(request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply | void> {
  if (!request.user) return reply.redirect('/login');
  if (request.user.role !== 'participant') {
    return reply.code(403).view('error.ejs', {
      title: 'Acesso restrito',
      message: 'Acesso restrito a participantes',
    });
  }
}
