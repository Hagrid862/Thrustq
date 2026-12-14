import { z } from 'zod';

/**
 * What went wrong, for code to branch on. The HTTP status says the same in less detail.
 * A thing the caller can't see answers `not_found`, exactly like a thing that doesn't exist.
 */
export const apiErrorCodeSchema = z.enum([
  'bad_request',
  'validation_failed',
  'unauthorized',
  'forbidden',
  'not_found',
  'conflict',
  'rate_limited',
  'internal_error',
  'service_unavailable',
]);

export type ApiErrorCode = z.infer<typeof apiErrorCodeSchema>;

/** One problem with the request input. `path` points into the validated value (body, query or path parameters). */
export const apiErrorIssueSchema = z.object({
  path: z.array(z.union([z.string(), z.number()])),
  message: z.string(),
});

export type ApiErrorIssue = z.infer<typeof apiErrorIssueSchema>;

/** The body of every error response of the API. */
export const apiErrorSchema = z.object({
  code: apiErrorCodeSchema,
  message: z.string(),
  /** Only for `validation_failed`. */
  issues: z.array(apiErrorIssueSchema).optional(),
  /** Only for a `409` on a description update: the issue's current `description_version`. */
  current_version: z.int().nonnegative().optional(),
  /** Matches the `x-request-id` response header and the server logs. */
  requestId: z.string(),
});

export type ApiError = z.infer<typeof apiErrorSchema>;
