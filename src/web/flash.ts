import './locals.js';
import type { FastifyInstance, FastifyReply } from 'fastify';

const COOKIE = 'catraca_flash';

/** Stores a one-shot message shown on the next rendered page. */
export function setFlash(reply: FastifyReply, message: string): void {
  reply.setCookie(COOKIE, encodeURIComponent(message), {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    signed: true,
    maxAge: 60,
  });
}

/** Reads and clears the flash cookie on GET requests, exposing it to views as `flash`. */
export function registerFlash(app: FastifyInstance): void {
  app.addHook('preHandler', async (request, reply) => {
    const raw = request.cookies[COOKIE];
    if (request.method !== 'GET' || !raw) return;
    const { valid, value } = request.unsignCookie(raw);
    reply.clearCookie(COOKIE, { path: '/' });
    if (valid && value) reply.locals = { ...reply.locals, flash: decodeURIComponent(value) };
  });
}
