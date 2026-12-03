import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Db } from '../db/database.js';
import { renderSections, type EventExtensions } from './extensions.js';
import { sendEventError } from './manage-page.js';
import { findPublicEvent, listShowcaseEvents, type EventRow } from './repository.js';

export const EVENT_UNAVAILABLE = 'Evento não disponível';

export interface PublicEventPageOptions {
  reply: FastifyReply;
  request: FastifyRequest;
  db: Db;
  ext: EventExtensions;
  event: EventRow;
  status?: number;
  /** Extra data per section id (e.g. purchase form errors, F03). */
  sectionData?: Record<string, Record<string, unknown>>;
}

/** Renders /events/{id}: event details plus the public sections (purchase, F03). */
export async function renderPublicEventPage(opts: PublicEventPageOptions): Promise<string> {
  const { reply, request, db, ext, event } = opts;
  const sections = await renderSections(ext.publicEventSections, { db, request, event }, opts.sectionData);
  return reply.code(opts.status ?? 200).viewAsync('events/public.ejs', { title: event.name, event, sections });
}

/** Showcase and public event page: only published, not cancelled events (R02). */
export function registerEventPublicRoutes(app: FastifyInstance, db: Db, ext: EventExtensions): void {
  app.get('/', async (_request, reply) => {
    const events = await listShowcaseEvents(db);
    return reply.viewAsync('home.ejs', { title: 'Vitrine', events });
  });

  app.get<{ Params: { id: string } }>('/events/:id', async (request, reply) => {
    const event = await findPublicEvent(db, request.params.id);
    if (!event) return sendEventError(reply, 404, EVENT_UNAVAILABLE);
    return renderPublicEventPage({ reply, request, db, ext, event });
  });
}
