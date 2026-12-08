import { z } from 'zod';

// Empty values (`DATABASE_URL=` in .env) count as not set.
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === '' ? undefined : value), schema.optional());

// The two forms Resend accepts: a bare address, or `Name <address>`.
const isSender = (value: string) => z.email().safeParse(/^[^<>\r\n]*<([^<>]*)>$/.exec(value)?.[1] ?? value).success;

const envSchema = z.object({
  NODE_ENV: optional(z.enum(['development', 'test', 'production'])).default('development'),
  PORT: optional(z.coerce.number().int().min(1).max(65535)).default(3001),
  DATABASE_URL: optional(z.url({ protocol: /^postgres(ql)?$/ })),
  LOG_LEVEL: optional(z.enum(['debug', 'info', 'warn', 'error'])).default('info'),
  // Defaults to `resend` in production and `local` elsewhere (see `loadConfig`).
  MAIL_TRANSPORT: optional(z.enum(['resend', 'local'])),
  // It goes into an HTTP header: `fetch` rejects a line break there with an error that quotes the whole value.
  RESEND_API_KEY: optional(z.string().regex(/^[!-~]+$/, 'Must not contain spaces or line breaks')),
  EMAIL_FROM: optional(z.string().refine(isSender, 'Must be an address or "Name <address>"')),
});

/** The validated environment. Read it through the `CONFIG` provider, never from `process.env`. */
export type Config = Omit<z.infer<typeof envSchema>, 'MAIL_TRANSPORT'> & {
  MAIL_TRANSPORT: 'resend' | 'local';
};

/** Injection token of the `Config`. */
export const CONFIG = Symbol('Config');

/**
 * Validates the environment. Throws one error that lists every bad variable.
 * The message names variables, never their values, which may be secrets.
 */
export function loadConfig(env: Record<string, string | undefined>): Config {
  const result = envSchema.safeParse(env);
  const problems = (result.error?.issues ?? []).map((issue) => `- ${issue.path.join('.')}: ${issue.message}`);
  const production = env.NODE_ENV === 'production';
  if (production && !env.DATABASE_URL) problems.push('- DATABASE_URL: Required in production');
  // The local transport writes sign-in links and codes to the log, so production never runs it.
  if (production && env.MAIL_TRANSPORT === 'local') {
    problems.push('- MAIL_TRANSPORT: The local transport is not allowed in production');
  }
  if (production || env.MAIL_TRANSPORT === 'resend') {
    const when = production ? 'in production' : 'with the resend transport';
    for (const name of ['RESEND_API_KEY', 'EMAIL_FROM']) {
      if (!env[name]) problems.push(`- ${name}: Required ${when}`);
    }
  }
  if (result.success && problems.length === 0) {
    return { ...result.data, MAIL_TRANSPORT: result.data.MAIL_TRANSPORT ?? (production ? 'resend' : 'local') };
  }
  throw new Error(`Invalid environment configuration:\n${problems.join('\n')}`);
}
