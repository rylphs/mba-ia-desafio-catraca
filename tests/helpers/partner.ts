import type { FastifyInstance } from 'fastify';

export const PARTNER_KEY = 'catraca-partner-key';

/**
 * Partner API request through inject(). `body` objects are sent as JSON, strings as-is
 * (to test malformed bodies). `key: null` omits the X-Api-Key header.
 */
export function partner(
  app: FastifyInstance,
  method: 'GET' | 'POST' | 'DELETE',
  url: string,
  body?: unknown,
  key: string | null = PARTNER_KEY,
) {
  const headers: Record<string, string> = {};
  if (key !== null) headers['x-api-key'] = key;
  if (body !== undefined) headers['content-type'] = 'application/json';
  return app.inject({
    method,
    url: `/api/partner${url}`,
    headers,
    payload: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
}
