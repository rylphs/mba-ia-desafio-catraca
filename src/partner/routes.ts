import type { FastifyInstance, FastifyReply } from 'fastify';
import type { Config } from '../config.js';
import type { Db } from '../db/database.js';
import { listShowcaseEvents } from '../events/repository.js';
import { purchaseTicket } from '../tickets/purchase.js';
import { isValidPartnerKey } from './auth.js';
import { parsePurchaseBody } from './schemas.js';
import { toPartnerEvent, toPartnerTicket } from './serializers.js';

export const PARTNER_PREFIX = '/api/partner';
export const JSON_CONTENT_TYPE = 'application/json; charset=utf-8';

/** Error codes fixed by the PRD (F04). */
export const PARTNER_ERRORS = {
  unauthorized: 'unauthorized',
  invalidRequest: 'invalid_request',
  eventNotAvailable: 'event_not_available',
  soldOut: 'sold_out',
  ticketNotFound: 'ticket_not_found',
  notFound: 'not_found',
  internal: 'internal_error',
} as const;

export function sendJson(reply: FastifyReply, status: number, body: unknown): FastifyReply {
  return reply.code(status).type(JSON_CONTENT_TYPE).send(body);
}

function sendError(reply: FastifyReply, status: number, error: string): FastifyReply {
  return sendJson(reply, status, { error });
}

/**
 * Partner API: an encapsulated plugin under /api/partner. Inside it, every request
 * (known routes and unknown ones) is checked for the key before anything else,
 * bodies are read as text (so malformed JSON becomes 422 invalid_request), and
 * every response, errors included, is JSON.
 */
export function registerPartnerApi(app: FastifyInstance, db: Db, config: Config): void {
  void app.register(
    async (api) => {
      api.addHook('onRequest', async (request, reply) => {
        if (!isValidPartnerKey(request.headers['x-api-key'], config.PARTNER_API_KEY)) {
          return sendError(reply, 401, PARTNER_ERRORS.unauthorized);
        }
      });

      api.removeAllContentTypeParsers();
      api.addContentTypeParser('*', { parseAs: 'string' }, (_request, body, done) => done(null, body));

      api.setNotFoundHandler(async (_request, reply) => sendError(reply, 404, PARTNER_ERRORS.notFound));

      api.setErrorHandler(async (error, request, reply) => {
        const status = (error as { statusCode?: number }).statusCode ?? 500;
        // Client errors raised by Fastify itself (body too large, bad encoding…) are invalid requests.
        if (status >= 400 && status < 500) return sendError(reply, 422, PARTNER_ERRORS.invalidRequest);
        request.log.error(error);
        return sendError(reply, 500, PARTNER_ERRORS.internal);
      });

      registerPartnerRoutes(api, db, config);
    },
    { prefix: PARTNER_PREFIX },
  );
}

function registerPartnerRoutes(api: FastifyInstance, db: Db, config: Config): void {
  // Published (not cancelled) events, the same query as the showcase (R02, R05).
  api.get('/events', async (_request, reply) => {
    const events = await listShowcaseEvents(db);
    return sendJson(reply, 200, events.map(toPartnerEvent));
  });

  // Order after the key: invalid body (422) → event not on sale (404) → sold out (409).
  api.post<{ Params: { eventId: string } }>('/events/:eventId/purchases', async (request, reply) => {
    const body = parsePurchaseBody(request.body);
    if (!body.ok) return sendError(reply, 422, PARTNER_ERRORS.invalidRequest);

    // The single purchase path, shared with the showcase (AGENTS.md, rule 5).
    const result = await purchaseTicket(
      db,
      {
        eventId: request.params.eventId,
        buyer: { email: body.data.buyerEmail },
        channel: 'partner',
        cardNumber: body.data.cardNumber,
      },
      { delayScale: config.GATEWAY_DELAY_SCALE },
    );
    if (result.ok) {
      return sendJson(reply, 202, { ticketId: result.ticket.id, code: result.ticket.code, status: result.ticket.status });
    }
    switch (result.reason) {
      case 'sold_out':
        return sendError(reply, 409, PARTNER_ERRORS.soldOut);
      case 'event_not_available':
        return sendError(reply, 404, PARTNER_ERRORS.eventNotAvailable);
      case 'invalid_card':
        // Already rejected by the body validation; kept for exhaustiveness.
        return sendError(reply, 422, PARTNER_ERRORS.invalidRequest);
    }
  });

  // Tickets of any channel (R09).
  api.get<{ Params: { ticketId: string } }>('/tickets/:ticketId', async (request, reply) => {
    const ticket = await db
      .selectFrom('tickets')
      .select(['id', 'code', 'event_id', 'status', 'checked_in_at'])
      .where('id', '=', request.params.ticketId)
      .executeTakeFirst();
    if (!ticket) return sendError(reply, 404, PARTNER_ERRORS.ticketNotFound);
    return sendJson(reply, 200, toPartnerTicket(ticket));
  });
}
