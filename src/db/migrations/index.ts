import type { Migration } from 'kysely/migration';
import * as m0001 from './0001_users_sessions.js';
import * as m0002 from './0002_events.js';
import * as m0003 from './0003_tickets_payments.js';

/**
 * Ordered list of migrations. Each feature appends its own entry here
 * (keys sort lexicographically, so keep the numeric prefix).
 */
export const migrations: Record<string, Migration> = {
  '0001_users_sessions': m0001,
  '0002_events': m0002,
  '0003_tickets_payments': m0003,
};
