import { z } from 'zod';

// Empty values (`DATABASE_URL=` in .env) count as not set.
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === '' ? undefined : value), schema.optional());

const envSchema = z.object({
  NODE_ENV: optional(z.enum(['development', 'test', 'production'])).default('development'),
  PORT: optional(z.coerce.number().int().min(1).max(65535)).default(3001),
  DATABASE_URL: optional(z.url({ protocol: /^postgres(ql)?$/ })),
  LOG_LEVEL: optional(z.enum(['debug', 'info', 'warn', 'error'])).default('info'),
});

/** The validated environment. Read it through the `CONFIG` provider, never from `process.env`. */
export type Config = z.infer<typeof envSchema>;

/** Injection token of the `Config`. */
export const CONFIG = Symbol('Config');

/**
 * Validates the environment. Throws one error that lists every bad variable.
 * The message names variables, never their values, which may be secrets.
 */
export function loadConfig(env: Record<string, string | undefined>): Config {
  const result = envSchema.safeParse(env);
  const problems = (result.error?.issues ?? []).map((issue) => `- ${issue.path.join('.')}: ${issue.message}`);
  if (env.NODE_ENV === 'production' && !env.DATABASE_URL) problems.push('- DATABASE_URL: Required in production');
  if (result.success && problems.length === 0) return result.data;
  throw new Error(`Invalid environment configuration:\n${problems.join('\n')}`);
}
