import type { EventStatus } from '../db/schema.js';

const LABELS: Record<EventStatus, string> = {
  draft: 'Rascunho',
  published: 'Publicado',
  cancelled: 'Cancelado',
};

export function eventStatusLabel(status: EventStatus): string {
  return LABELS[status];
}
