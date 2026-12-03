import type { EventRow } from '../events/repository.js';
import { toIsoWithOffset } from '../events/time.js';
import { availableSeats } from '../tickets/availability.js';
import type { TicketRow } from '../tickets/purchase.js';

export interface PartnerEvent {
  id: string;
  name: string;
  startsAt: string;
  priceCents: number;
  availableSeats: number;
}

export interface PartnerTicket {
  ticketId: string;
  code: string;
  eventId: string;
  status: string;
  checkedIn: boolean;
}

export function toPartnerEvent(event: EventRow): PartnerEvent {
  return {
    id: event.id,
    name: event.name,
    startsAt: toIsoWithOffset(event.starts_at),
    priceCents: event.price_cents,
    availableSeats: availableSeats(event),
  };
}

export function toPartnerTicket(ticket: Pick<TicketRow, 'id' | 'code' | 'event_id' | 'status' | 'checked_in_at'>): PartnerTicket {
  return {
    ticketId: ticket.id,
    code: ticket.code,
    eventId: ticket.event_id,
    status: ticket.status,
    checkedIn: ticket.checked_in_at !== null,
  };
}
