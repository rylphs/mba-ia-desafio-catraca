import { z } from 'zod';

export const DELAY_SCALE_MESSAGE = 'GATEWAY_DELAY_SCALE < 1 só é permitido com NODE_ENV=test';

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
    PORT: z.coerce.number().int().positive().default(3000),
    DATABASE_URL: z.string().min(1).default('postgres://catraca:catraca@localhost:5432/catraca'),
    // Development default, documented in README. Not a payment secret.
    SESSION_SECRET: z.string().min(16).default('catraca-dev-session-secret-change-me'),
    // Multiplies the simulated gateway delays. Only test environments may shorten them (AGENTS.md, rule 6).
    GATEWAY_DELAY_SCALE: z.coerce.number().positive().default(1),
    // Partner API key (header X-Api-Key), documented in README.
    PARTNER_API_KEY: z.string().min(1).default('catraca-partner-key'),
  })
  .superRefine((env, ctx) => {
    if (env.GATEWAY_DELAY_SCALE < 1 && env.NODE_ENV !== 'test') {
      ctx.addIssue({ code: 'custom', path: ['GATEWAY_DELAY_SCALE'], message: DELAY_SCALE_MESSAGE });
    }
  });

export type Config = Readonly<z.infer<typeof envSchema>>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Configuração inválida — ${details}`);
  }
  return Object.freeze(parsed.data);
}
