import type { FastifyInstance } from 'fastify';
import { requireOrganizer } from '../auth/guards.js';
import type { Db } from '../db/database.js';
import { setFlash } from '../web/flash.js';
import type { EventExtensions } from './extensions.js';
import { eventStatusLabel } from './labels.js';
import { loadOwnedEventOr404, renderManagePage, sendEventError } from './manage-page.js';
import { listOrganizerEvents } from './repository.js';
import {
  cancelEvent,
  createEvent,
  EVENT_ACTION_MESSAGES,
  EventActionError,
  publishEvent,
  updateEvent,
} from './service.js';
import { parseEventForm, type EventFormValues } from './validation.js';

type IdParams = { Params: { id: string }; Body: Record<string, unknown> };

const EMPTY_FORM: EventFormValues = { name: '', startsAt: '', venue: '', capacity: '', price: '' };

/** Organizer area: list, create and manage own events (R01–R04, R11, R13). */
export function registerEventOrganizerRoutes(app: FastifyInstance, db: Db, ext: EventExtensions): void {
  const guard = { preHandler: requireOrganizer };
  const manageUrl = (id: string) => `/organizer/events/${id}`;

  app.get('/organizer/events', guard, async (request, reply) => {
    const events = await listOrganizerEvents(db, request.user!.id);
    return reply.viewAsync('organizer/events-list.ejs', { title: 'Meus eventos', events, eventStatusLabel });
  });

  app.get('/organizer/events/new', guard, async (_request, reply) => {
    return reply.viewAsync('organizer/event-new.ejs', { title: 'Novo evento', errors: [], values: EMPTY_FORM });
  });

  app.post<{ Body: Record<string, unknown> }>('/organizer/events', guard, async (request, reply) => {
    const form = parseEventForm(request.body);
    if (!form.ok) {
      return reply
        .code(422)
        .viewAsync('organizer/event-new.ejs', { title: 'Novo evento', errors: form.errors, values: form.values });
    }
    const event = await createEvent(db, request.user!.id, form.data);
    setFlash(reply, EVENT_ACTION_MESSAGES.created);
    return reply.redirect(manageUrl(event.id));
  });

  app.get<IdParams>('/organizer/events/:id', guard, async (request, reply) => {
    const event = await loadOwnedEventOr404(db, request, reply);
    if (!event) return reply;
    return renderManagePage({ reply, request, db, ext, event });
  });

  app.post<IdParams>('/organizer/events/:id/edit', guard, async (request, reply) => {
    const event = await loadOwnedEventOr404(db, request, reply);
    if (!event) return reply;
    if (event.status === 'cancelled') return sendEventError(reply, 409, EVENT_ACTION_MESSAGES.cancelled);
    const form = parseEventForm(request.body);
    if (!form.ok) {
      return renderManagePage({ reply, request, db, ext, event, status: 422, errors: form.errors, values: form.values });
    }
    try {
      await updateEvent(db, event.id, request.user!.id, form.data);
    } catch (err) {
      if (err instanceof EventActionError && err.code === 'capacity_below_occupied') {
        return renderManagePage({ reply, request, db, ext, event, status: 422, errors: [err.userMessage], values: form.values });
      }
      if (err instanceof EventActionError) return sendEventError(reply, err.status, err.userMessage);
      throw err;
    }
    setFlash(reply, EVENT_ACTION_MESSAGES.updated);
    return reply.redirect(manageUrl(event.id));
  });

  app.post<IdParams>('/organizer/events/:id/publish', guard, async (request, reply) => {
    try {
      await publishEvent(db, request.params.id, request.user!.id);
    } catch (err) {
      if (err instanceof EventActionError) return sendEventError(reply, err.status, err.userMessage);
      throw err;
    }
    setFlash(reply, EVENT_ACTION_MESSAGES.published);
    return reply.redirect(manageUrl(request.params.id));
  });

  app.post<IdParams>('/organizer/events/:id/cancel', guard, async (request, reply) => {
    try {
      await cancelEvent(db, ext.cancellationHooks, request.params.id, request.user!.id);
    } catch (err) {
      if (err instanceof EventActionError) return sendEventError(reply, err.status, err.userMessage);
      // A cancellation hook failed: the transaction was rolled back and the event is still published.
      request.log.error(err);
      return sendEventError(reply, 500, EVENT_ACTION_MESSAGES.cancelFailed);
    }
    setFlash(reply, EVENT_ACTION_MESSAGES.cancelledOk);
    return reply.redirect(manageUrl(request.params.id));
  });
}
