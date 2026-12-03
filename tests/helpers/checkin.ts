import type { FastifyInstance } from 'fastify';

/** POST of the check-in form. `cookie` undefined = visitor. */
export function checkIn(app: FastifyInstance, cookie: string | undefined, eventId: string, code: string) {
  return app.inject({
    method: 'POST',
    url: `/organizer/events/${eventId}/check-in`,
    headers: cookie ? { cookie } : {},
    payload: { code },
  });
}

/** The highlighted check-in message of a management page, or null. */
export function checkInMessage(html: string): string | null {
  return /data-checkin-result="[a-z_]+"[^>]*>([^<]*)</.exec(html)?.[1] ?? null;
}
