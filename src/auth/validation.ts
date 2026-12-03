import { z } from 'zod';

export const MESSAGES = {
  nameRequired: 'Informe seu nome',
  nameTooLong: 'O nome deve ter no máximo 100 caracteres',
  emailInvalid: 'E-mail inválido',
  emailTaken: 'E-mail já cadastrado',
  passwordShort: 'A senha deve ter pelo menos 8 caracteres',
  badCredentials: 'E-mail ou senha inválidos',
  signupOk: 'Conta criada com sucesso',
} as const;

const email = z
  .string({ error: MESSAGES.emailInvalid })
  .trim()
  .toLowerCase()
  .pipe(z.email({ error: MESSAGES.emailInvalid }));

export const signupSchema = z.object({
  name: z
    .string({ error: MESSAGES.nameRequired })
    .trim()
    .min(1, { error: MESSAGES.nameRequired })
    .max(100, { error: MESSAGES.nameTooLong }),
  email,
  password: z.string({ error: MESSAGES.passwordShort }).min(8, { error: MESSAGES.passwordShort }),
});

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().default(''),
  password: z.string().default(''),
});

export type SignupInput = z.infer<typeof signupSchema>;

/** First validation message, following the schema's field order (name -> email -> password). */
export function firstError(error: z.ZodError): string {
  return error.issues[0]?.message ?? MESSAGES.emailInvalid;
}
