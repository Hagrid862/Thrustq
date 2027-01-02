import { z } from 'zod';

// What the app's webhook reads besides pull requests and pushes (`github/github-payload.ts`). Deliveries only say that
// something changed: what it now is, is asked of GitHub.

const id = z.number().int().positive();

export const commonSchema = z.object({
  action: z.string().optional(),
  installation: z.object({ id }).optional(),
  repository: z.object({ id, full_name: z.string().max(200), private: z.boolean() }).optional(),
});

const issueRef = z.object({
  number: id.max(2_147_483_647),
  created_at: z.string(),
  pull_request: z.unknown().optional(),
});

/** `issues` and `issue_comment`. A comment on a pull request comes here too, with `pull_request` set. */
export const issueEventSchema = z.object({ issue: issueRef });

const sha = z.string().regex(/^[0-9a-f]{7,64}$/i);

export const checkSuiteEventSchema = z.object({ check_suite: z.object({ head_sha: sha }) });
export const statusEventSchema = z.object({ sha });
export const pullRequestHeadSchema = z.object({ pull_request: z.object({ number: id, head: z.object({ sha }) }) });
export const pushShasSchema = z.object({ commits: z.array(z.object({ id: sha })).optional() });

const installedRepository = z.object({ id, full_name: z.string().optional(), private: z.boolean().optional() });
export type InstalledRepository = z.infer<typeof installedRepository>;

export const installationCreatedEventSchema = z.object({ repositories: z.array(installedRepository).optional() });

export const installationRepositoriesEventSchema = z.object({
  repositories_added: z.array(installedRepository).optional(),
  repositories_removed: z.array(z.object({ id })).optional(),
});
