import type { TicketStatus } from '../db/schema.js';

const LABELS: Record<TicketStatus, string> = {
  pending: 'pendente',
  confirmed: 'confirmado',
  declined: 'recusado',
  cancelled: 'cancelado',
  refunded: 'estornado',
};

/** Interface label of a ticket status (PRD, "Status do Ingresso"). */
export function ticketStatusLabel(status: TicketStatus): string {
  return LABELS[status];
}
