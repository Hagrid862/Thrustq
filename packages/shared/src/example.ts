import { z } from 'zod';
import { issueStatusSchema } from './issue-status.js';

// The example module of the API (apps/api/src/example): a template for real routes. Delete with it.

export const exampleSchema = z.object({
  id: z.uuid(),
  title: z.string().trim().min(1).max(200),
  status: issueStatusSchema,
});

export type Example = z.infer<typeof exampleSchema>;

export const createExampleSchema = exampleSchema.omit({ id: true });

export type CreateExample = z.infer<typeof createExampleSchema>;

export const exampleParamsSchema = z.object({ id: z.uuid() });

export type ExampleParams = z.infer<typeof exampleParamsSchema>;
