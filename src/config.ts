import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().min(1).default('postgres://catraca:catraca@localhost:5432/catraca'),
  // Development default, documented in README. Not a payment secret.
  SESSION_SECRET: z.string().min(16).default('catraca-dev-session-secret-change-me'),
});

export type Config = Readonly<z.infer<typeof envSchema>>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return Object.freeze(envSchema.parse(env));
}
