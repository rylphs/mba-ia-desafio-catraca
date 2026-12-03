import { afterAll } from 'vitest';
import { sql } from 'kysely';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/app.js';
import { loadConfig, type Config } from '../../src/config.js';
import { createDb, type Db } from '../../src/db/database.js';
import type { Role } from '../../src/db/schema.js';
import { hashPassword } from '../../src/auth/passwords.js';
import { newId } from '../../src/lib/ids.js';
import type { EventExtensions } from '../../src/events/extensions.js';

export const testConfig: Config = loadConfig({ ...process.env, NODE_ENV: 'test' });

let sharedDb: Db | undefined;

/** One pool per test file, closed automatically after the file. */
export function getTestDb(): Db {
  if (!sharedDb) {
    sharedDb = createDb(testConfig.DATABASE_URL);
    afterAll(async () => {
      await sharedDb?.destroy();
      sharedDb = undefined;
    });
  }
  return sharedDb;
}

export async function buildTestApp(opts: { extensions?: EventExtensions } = {}): Promise<FastifyInstance> {
  const app = await buildApp({ db: getTestDb(), config: testConfig, extensions: opts.extensions });
  await app.ready();
  return app;
}

/** Empties every application table (keeps the migration bookkeeping tables). */
export async function resetDb(db: Db = getTestDb()): Promise<void> {
  const { rows } = await sql<{ tablename: string }>`
    select tablename from pg_tables
    where schemaname = 'public' and tablename not like 'kysely_migration%'`.execute(db);
  if (rows.length === 0) return;
  const list = rows.map((r) => `"${r.tablename}"`).join(', ');
  await sql.raw(`TRUNCATE ${list} RESTART IDENTITY CASCADE`).execute(db);
}

export interface TestUser {
  id: string;
  name: string;
  email: string;
  password: string;
  role: Role;
}

export async function createUser(
  overrides: Partial<Omit<TestUser, 'id'>> = {},
  db: Db = getTestDb(),
): Promise<TestUser> {
  const user: TestUser = {
    id: newId('usr'),
    name: overrides.name ?? 'Usuário Teste',
    email: overrides.email ?? `${newId('u')}@example.com`,
    password: overrides.password ?? 'segredo123',
    role: overrides.role ?? 'participant',
  };
  await db
    .insertInto('users')
    .values({
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      password_hash: await hashPassword(user.password),
    })
    .execute();
  return user;
}

/**
 * Builds a Cookie header from the Set-Cookie headers of an inject() response.
 * inject() exposes decoded values, so they are re-encoded here exactly like a
 * browser echoes the raw Set-Cookie value back (signatures cover the raw value).
 */
export function cookieHeader(res: { cookies: Array<{ name: string; value: string }> }, previous = ''): string {
  const jar = new Map<string, string>();
  for (const part of previous.split('; ').filter(Boolean)) {
    const i = part.indexOf('=');
    jar.set(part.slice(0, i), part.slice(i + 1));
  }
  for (const c of res.cookies) {
    if (c.value === '') jar.delete(c.name);
    else jar.set(c.name, encodeURIComponent(c.value));
  }
  return [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
}

/** Logs in through POST /login and returns the Cookie header for later requests. */
export async function loginAs(app: FastifyInstance, email: string, password = 'segredo123'): Promise<string> {
  const res = await app.inject({ method: 'POST', url: '/login', payload: { email, password } });
  if (res.statusCode !== 302) throw new Error(`login failed for ${email}: ${res.statusCode}`);
  return cookieHeader(res);
}
