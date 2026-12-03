import type { Migration } from 'kysely/migration';
import * as m0001 from './0001_users_sessions.js';

/**
 * Ordered list of migrations. Each feature appends its own entry here
 * (keys sort lexicographically, so keep the numeric prefix).
 */
export const migrations: Record<string, Migration> = {
  '0001_users_sessions': m0001,
};
