import { z } from 'zod';

// What is read from GitHub's answers. Only the fields used; everything else is dropped.

export const userSchema = z.object({ id: z.number(), login: z.string(), type: z.string().optional() });

const viaAppSchema = z.object({ id: z.number() }).nullish();

export const manifestConversionSchema = z.object({
  id: z.number(),
  slug: z.string(),
  name: z.string(),
  html_url: z.url(),
  owner: z.object({ login: z.string() }),
  client_id: z.string(),
  client_secret: z.string(),
  webhook_secret: z.string(),
  pem: z.string(),
});

export const installationSchema = z.object({
  id: z.number(),
  account: z.object({ login: z.string() }).nullable(),
  html_url: z.url(),
  suspended_at: z.string().nullish(),
});

export const repositorySchema = z.object({
  id: z.number(),
  full_name: z.string(),
  private: z.boolean(),
  has_issues: z.boolean().optional(),
});

export const repositoryInstallationSchema = z.object({ id: z.number() });

export const installationRepositoriesSchema = z.object({ repositories: z.array(repositorySchema) });

export const accessTokenSchema = z.object({ token: z.string(), expires_at: z.string() });

export const labelSchema = z.union([z.string().transform((name) => ({ name })), z.object({ name: z.string() })]);

export const issueSchema = z.object({
  number: z.number(),
  title: z.string(),
  body: z.string().nullish(),
  state: z.enum(['open', 'closed']),
  state_reason: z.string().nullish(),
  labels: z.array(labelSchema).default([]),
  assignees: z.array(userSchema).nullish(),
  user: userSchema.nullable(),
  author_association: z.string().optional(),
  pull_request: z.unknown().optional(),
  performed_via_github_app: viaAppSchema,
  created_at: z.string(),
  html_url: z.url(),
});
export type ApiIssue = z.output<typeof issueSchema>;

export const commentSchema = z.object({
  id: z.number(),
  body: z.string().nullish(),
  user: userSchema.nullable(),
  author_association: z.string().optional(),
  performed_via_github_app: viaAppSchema,
  created_at: z.string(),
  issue_url: z.string().optional(),
});
export type ApiComment = z.output<typeof commentSchema>;

export const createdCommentSchema = z.object({ id: z.number(), body: z.string().nullish() });

export const checkRunsSchema = z.object({
  check_runs: z.array(z.object({ status: z.string(), conclusion: z.string().nullish() })),
});

export const combinedStatusSchema = z.object({ state: z.string(), total_count: z.number() });

export const reviewSchema = z.object({
  user: userSchema.nullable(),
  state: z.string(),
  author_association: z.string().optional(),
});

/** `/login/oauth/access_token` answers 200 with an `error` for a bad code. */
export const oauthTokenSchema = z.object({ access_token: z.string().optional(), error: z.string().optional() });
