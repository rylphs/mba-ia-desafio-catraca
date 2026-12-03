import type { FastifyInstance } from 'fastify';
import { requireOrganizer } from '../auth/guards.js';
import type { Db } from '../db/database.js';
import type { EventExtensions } from '../events/extensions.js';
import { loadOwnedEventOr404, renderManagePage } from '../events/manage-page.js';
import { checkInTicket } from './service.js';

export const CHECKIN_SECTION_ID = 'checkin';

/** Check-in section of /organizer/events/{id} and its form submission (R10, R13). */
export function registerCheckInRoutes(app: FastifyInstance, db: Db, ext: EventExtensions): void {
  if (!ext.managementSections.some((s) => s.id === CHECKIN_SECTION_ID)) {
    ext.managementSections.push({
      id: CHECKIN_SECTION_ID,
      order: 10,
      template: 'checkin/section.ejs',
      load: async () => ({ result: null, code: '' }),
    });
  }

  app.post<{ Params: { id: string }; Body: { code?: unknown } }>(
    '/organizer/events/:id/check-in',
    { preHandler: requireOrganizer },
    async (request, reply) => {
      // Someone else's event (or a missing one) → 404 Evento não encontrado, nothing changes (R13).
      const event = await loadOwnedEventOr404(db, request, reply);
      if (!event) return reply;

      const result = await checkInTicket(db, event.id, request.body?.code);
      const typed = typeof request.body?.code === 'string' ? request.body.code : '';
      return renderManagePage({
        reply,
        request,
        db,
        ext,
        event,
        sectionData: { [CHECKIN_SECTION_ID]: { result, code: result.outcome === 'admitted' ? '' : typed } },
      });
    },
  );
}
