import { z } from 'zod';

export const healthSchema = z.object({
  status: z.literal('ok'),
  database: z.enum(['ok', 'not-configured']),
});

export type Health = z.infer<typeof healthSchema>;
