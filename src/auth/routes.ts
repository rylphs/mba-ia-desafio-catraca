import type { FastifyInstance } from 'fastify';
import type { Db } from '../db/database.js';
import { newId } from '../lib/ids.js';
import { setFlash } from '../web/flash.js';
import { hashPassword, verifyPassword } from './passwords.js';
import {
  clearSessionCookie,
  createSession,
  destroySession,
  readSessionToken,
  setSessionCookie,
} from './sessions.js';
import { firstError, loginSchema, MESSAGES, signupSchema } from './validation.js';

type FormBody = Record<string, string | undefined>;

function isUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === '23505';
}

export function registerAuthRoutes(app: FastifyInstance, db: Db): void {
  app.get('/signup', async (request, reply) => {
    if (request.user) return reply.redirect('/');
    return reply.viewAsync('signup.ejs', { title: 'Criar conta', error: null, values: {} });
  });

  app.post<{ Body: FormBody }>('/signup', async (request, reply) => {
    const body = request.body ?? {};
    const values = { name: body.name ?? '', email: body.email ?? '' };
    const parsed = signupSchema.safeParse(body);
    if (!parsed.success) {
      return reply.code(422).viewAsync('signup.ejs', { title: 'Criar conta', error: firstError(parsed.error), values });
    }
    const { name, email, password } = parsed.data;
    const id = newId('usr');
    try {
      // Role is always participant: no field of the form can choose it.
      await db
        .insertInto('users')
        .values({ id, name, email, role: 'participant', password_hash: await hashPassword(password) })
        .execute();
    } catch (err) {
      if (isUniqueViolation(err)) {
        return reply.code(422).viewAsync('signup.ejs', { title: 'Criar conta', error: MESSAGES.emailTaken, values });
      }
      throw err;
    }
    setSessionCookie(reply, await createSession(db, id));
    setFlash(reply, MESSAGES.signupOk);
    return reply.redirect('/');
  });

  app.get('/login', async (request, reply) => {
    if (request.user) return reply.redirect(request.user.role === 'organizer' ? '/organizer/events' : '/');
    return reply.viewAsync('login.ejs', { title: 'Entrar', error: null, values: {} });
  });

  app.post<{ Body: FormBody }>('/login', async (request, reply) => {
    const { email, password } = loginSchema.parse(request.body ?? {});
    const user = email
      ? await db.selectFrom('users').selectAll().where('email', '=', email).executeTakeFirst()
      : undefined;
    if (!user || !(await verifyPassword(password, user.password_hash))) {
      return reply
        .code(401)
        .viewAsync('login.ejs', { title: 'Entrar', error: MESSAGES.badCredentials, values: { email } });
    }
    setSessionCookie(reply, await createSession(db, user.id));
    return reply.redirect(user.role === 'organizer' ? '/organizer/events' : '/');
  });

  app.post('/logout', async (request, reply) => {
    const token = readSessionToken(request.cookies, (v) => request.unsignCookie(v));
    if (token) await destroySession(db, token);
    clearSessionCookie(reply);
    return reply.redirect('/');
  });
}
