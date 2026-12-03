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

/** Database interface. Later features add their tables here. */
export interface Database {
  users: UsersTable;
  sessions: SessionsTable;
}

// Re-exported for later tables that use serial/generated columns.
export type { Generated };
