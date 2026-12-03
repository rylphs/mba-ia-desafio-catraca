import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE tickets (
      id text PRIMARY KEY,
      code text NOT NULL CONSTRAINT tickets_code_key UNIQUE
        CONSTRAINT tickets_code_check CHECK (code ~ '^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$'),
      event_id text NOT NULL REFERENCES events(id),
      buyer_user_id text REFERENCES users(id),
      buyer_email text,
      channel text NOT NULL CONSTRAINT tickets_channel_check CHECK (channel IN ('showcase', 'partner')),
      status text NOT NULL DEFAULT 'pending'
        CONSTRAINT tickets_status_check CHECK (status IN ('pending', 'confirmed', 'declined', 'cancelled', 'refunded')),
      price_paid_cents integer NOT NULL CONSTRAINT tickets_price_check CHECK (price_paid_cents > 0),
      checked_in_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT tickets_buyer_check CHECK (buyer_user_id IS NOT NULL OR buyer_email IS NOT NULL)
    )`.execute(db);
  await sql`CREATE INDEX tickets_event_status_idx ON tickets (event_id, status)`.execute(db);
  await sql`CREATE INDEX tickets_buyer_idx ON tickets (buyer_user_id, created_at DESC)`.execute(db);

  await sql`
    CREATE TABLE payment_attempts (
      id text PRIMARY KEY,
      ticket_id text NOT NULL CONSTRAINT payment_attempts_ticket_key UNIQUE REFERENCES tickets(id),
      card_last4 text NOT NULL,
      outcome text NOT NULL CONSTRAINT payment_attempts_outcome_check CHECK (outcome IN ('approved', 'declined')),
      due_at timestamptz NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      processed_at timestamptz,
      result text CONSTRAINT payment_attempts_result_check CHECK (result IN ('applied', 'ignored'))
    )`.execute(db);
  await sql`CREATE INDEX payment_attempts_due_idx ON payment_attempts (due_at) WHERE processed_at IS NULL`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE payment_attempts`.execute(db);
  await sql`DROP TABLE tickets`.execute(db);
}
