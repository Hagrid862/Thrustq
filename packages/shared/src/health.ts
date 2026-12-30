import { z } from 'zod';

export const healthSchema = z.object({
  status: z.literal('ok'),
  database: z.enum(['ok', 'not-configured']),
  /**
   * Whether every migration of the running API version is applied and the data it needs filled in. One word on
   * purpose: the route is public, so it names no migration and gives no count. `unknown` when that could not be read.
   */
  migrations: z.enum(['current', 'pending', 'unknown']),
});

export type Health = z.infer<typeof healthSchema>;
