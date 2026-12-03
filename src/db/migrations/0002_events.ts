import { sql, type Kysely } from 'kysely';

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE events (
      id text PRIMARY KEY,
      organizer_id text NOT NULL REFERENCES users(id),
      name text NOT NULL CONSTRAINT events_name_check CHECK (char_length(name) BETWEEN 1 AND 120),
      starts_at timestamptz NOT NULL,
      venue text NOT NULL CONSTRAINT events_venue_check CHECK (char_length(venue) BETWEEN 1 AND 200),
      capacity integer NOT NULL CONSTRAINT events_capacity_check CHECK (capacity BETWEEN 1 AND 100000),
      price_cents integer NOT NULL CONSTRAINT events_price_check CHECK (price_cents BETWEEN 1 AND 10000000),
      status text NOT NULL DEFAULT 'draft'
        CONSTRAINT events_status_check CHECK (status IN ('draft', 'published', 'cancelled')),
      occupied_seats integer NOT NULL DEFAULT 0,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      published_at timestamptz,
      cancelled_at timestamptz,
      CONSTRAINT events_occupied_check CHECK (occupied_seats >= 0 AND occupied_seats <= capacity)
    )`.execute(db);

  await sql`CREATE INDEX events_organizer_idx ON events (organizer_id, starts_at)`.execute(db);
  await sql`CREATE INDEX events_showcase_idx ON events (starts_at) WHERE status = 'published'`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE events`.execute(db);
}
