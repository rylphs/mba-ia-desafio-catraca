import type { ColumnType, Generated } from 'kysely';

export type Role = 'organizer' | 'participant';

export interface UsersTable {
  id: string;
  name: string;
  email: string;
  password_hash: string;
  role: Role;
  created_at: ColumnType<Date, Date | string | undefined, never>;
}

export interface SessionsTable {
  token_hash: string;
  user_id: string;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  expires_at: ColumnType<Date, Date | string, Date | string>;
}

export type EventStatus = 'draft' | 'published' | 'cancelled';

export interface EventsTable {
  id: string;
  organizer_id: string;
  name: string;
  starts_at: ColumnType<Date, Date | string, Date | string>;
  venue: string;
  capacity: number;
  price_cents: number;
  status: ColumnType<EventStatus, EventStatus | undefined, EventStatus>;
  /** Pending + confirmed tickets. Maintained by the purchase flow (F03) and the cancellation settlement (F06). */
  occupied_seats: ColumnType<number, number | undefined, number>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
  published_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  cancelled_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
}

export type TicketStatus = 'pending' | 'confirmed' | 'declined' | 'cancelled' | 'refunded';
export type SaleChannel = 'showcase' | 'partner';

export interface TicketsTable {
  id: string;
  code: string;
  event_id: string;
  buyer_user_id: string | null;
  buyer_email: string | null;
  channel: SaleChannel;
  status: ColumnType<TicketStatus, TicketStatus | undefined, TicketStatus>;
  price_paid_cents: number;
  /** Set by check-in (F05); `checkedIn` = not null. */
  checked_in_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>;
}

export type PaymentOutcome = 'approved' | 'declined';

export interface PaymentAttemptsTable {
  id: string;
  ticket_id: string;
  card_last4: string;
  outcome: PaymentOutcome;
  due_at: ColumnType<Date, Date | string, Date | string>;
  created_at: ColumnType<Date, Date | string | undefined, never>;
  processed_at: ColumnType<Date | null, Date | string | null | undefined, Date | string | null>;
  result: ColumnType<'applied' | 'ignored' | null, 'applied' | 'ignored' | null | undefined, 'applied' | 'ignored' | null>;
}

/** Database interface. Later features add their tables here. */
export interface Database {
  users: UsersTable;
  sessions: SessionsTable;
  events: EventsTable;
  tickets: TicketsTable;
  payment_attempts: PaymentAttemptsTable;
}

// Re-exported for later tables that use serial/generated columns.
export type { Generated };
