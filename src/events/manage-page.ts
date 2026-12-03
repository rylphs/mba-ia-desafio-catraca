import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Db } from '../db/database.js';
import { renderSections, type EventExtensions } from './extensions.js';
import { eventStatusLabel } from './labels.js';
import { findOwnedEvent, type EventRow } from './repository.js';
import { EVENT_ACTION_MESSAGES } from './service.js';
import { toLocalInputValue } from './time.js';
import type { EventFormValues } from './validation.js';

/** Sends an error page (status + message) and returns the reply. */
export function sendEventError(reply: FastifyReply, status: number, message: string): FastifyReply {
  return reply.code(status).view('error.ejs', { title: message, message });
}

/**
 * Loads `:id` for the logged-in organizer. When the event is missing or belongs to someone
 * else, sends `404 Evento não encontrado` (no event data at all, R13) and returns undefined:
 * the caller must then `return reply`.
 */
export async function loadOwnedEventOr404(
  db: Db,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<EventRow | undefined> {
  const id = (request.params as { id?: string }).id ?? '';
  const event = request.user ? await findOwnedEvent(db, id, request.user.id) : undefined;
  if (!event) sendEventError(reply, 404, EVENT_ACTION_MESSAGES.notFound);
  return event;
}

/** `10050` → `100,50` (value of the price input). */
export function centsToInput(cents: number): string {
  return `${Math.floor(cents / 100)},${String(cents % 100).padStart(2, '0')}`;
}

export function eventToFormValues(event: EventRow): EventFormValues {
  return {
    name: event.name,
    startsAt: toLocalInputValue(event.starts_at),
    venue: event.venue,
    capacity: String(event.capacity),
    price: centsToInput(event.price_cents),
  };
}

export interface ManagePageOptions {
  reply: FastifyReply;
  request: FastifyRequest;
  db: Db;
  ext: EventExtensions;
  event: EventRow;
  status?: number;
  errors?: string[];
  values?: EventFormValues;
  /** Extra data per section id (e.g. the result of a check-in just submitted). */
  sectionData?: Record<string, Record<string, unknown>>;
}

/** Renders /organizer/events/{id}: details, edit form, actions and the extension sections. */
export async function renderManagePage(opts: ManagePageOptions): Promise<string> {
  const { reply, request, db, ext, event } = opts;
  const sections = await renderSections(ext.managementSections, { db, request, event }, opts.sectionData);
  return reply.code(opts.status ?? 200).viewAsync('organizer/event-manage.ejs', {
    title: event.name,
    event,
    statusLabel: eventStatusLabel(event.status),
    errors: opts.errors ?? [],
    values: opts.values ?? eventToFormValues(event),
    sections,
  });
}
