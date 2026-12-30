import { z } from 'zod';
import { timestampSchema } from './sync/types.js';

// The GitHub App (docs/guides/github-app.md, docs/architecture/github-app.md): the app a workspace registers, where it
// is installed, the issue syncs, and a person's connected GitHub account. Plain endpoints, online only. What an owner
// sees never holds a key or a secret of the app: the API keeps them.

/** A GitHub organisation or user name. */
export const githubLoginSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/, 'Must be a GitHub organization name');

const githubId = z.int().positive();

export const githubAppSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  /** Who owns the app on GitHub: the only account it can be installed on. */
  owner: z.string(),
  /** The app's page on GitHub. */
  url: z.string(),
  installUrl: z.string(),
  /** Whether pull requests and commits that name an issue get a comment that links it. */
  linkComments: z.boolean(),
  /** Whether commits pushed with a magic word and an issue ID are linked. */
  linkCommits: z.boolean(),
  lastDeliveryAt: timestampSchema.nullable(),
  /** The owner who connected the app is no longer an owner: nothing is read or written until another takes it over. */
  paused: z.boolean(),
  /** The stored keys can't be read any more (the server's secret changed): the app has to be registered again. */
  unreadable: z.boolean(),
  createdAt: timestampSchema,
});
export type GithubApp = z.infer<typeof githubAppSchema>;

export const githubSyncDirectionSchema = z.enum(['import', 'two_way']);
export type GithubSyncDirection = z.infer<typeof githubSyncDirectionSchema>;

/** Why a sync does nothing: its project or team became private, its private repository public, or it lost access. */
export const githubSyncPauseSchema = z.enum(['private_project', 'repository_public', 'no_access']);
export type GithubSyncPause = z.infer<typeof githubSyncPauseSchema>;

export const githubSyncSchema = z.object({
  id: z.uuid(),
  repository: z.string(),
  repositoryPrivate: z.boolean(),
  projectId: z.uuid(),
  direction: githubSyncDirectionSchema,
  paused: githubSyncPauseSchema.nullable(),
  /** The last thing that could not be synced, in words for the owner, or `null`. */
  problem: z.string().nullable(),
  createdAt: timestampSchema,
});
export type GithubSync = z.infer<typeof githubSyncSchema>;

/** `GET /api/integrations/github-app`. */
export const githubAppStateSchema = z.object({ app: githubAppSchema.nullable(), syncs: z.array(githubSyncSchema) });
export type GithubAppState = z.infer<typeof githubAppStateSchema>;

export const githubRepositorySchema = z.object({ id: githubId, name: z.string(), private: z.boolean() });
export type GithubRepository = z.infer<typeof githubRepositorySchema>;

export const githubInstallationSchema = z.object({
  id: githubId,
  account: z.string(),
  /** Where the repositories of this installation are picked, on GitHub. */
  manageUrl: z.string(),
  repositories: z.array(githubRepositorySchema),
});
export type GithubInstallation = z.infer<typeof githubInstallationSchema>;

/** `GET /api/integrations/github-app/installations`, read from GitHub each time. */
export const githubInstallationsSchema = z.object({ installations: z.array(githubInstallationSchema) });
export type GithubInstallations = z.infer<typeof githubInstallationsSchema>;

export const createGithubManifestSchema = z.strictObject({ organization: githubLoginSchema.optional() });
export type CreateGithubManifest = z.infer<typeof createGithubManifestSchema>;

/** What the browser posts to GitHub to register the app: `manifest` in a form sent to `action`. */
export const githubManifestSchema = z.object({ action: z.string(), manifest: z.string() });
export type GithubManifest = z.infer<typeof githubManifestSchema>;

/** The `code` and `state` GitHub sends a person back with. */
export const githubCodeSchema = z.strictObject({
  code: z.string().regex(/^[A-Za-z0-9_-]{1,200}$/),
  state: z.string().regex(/^[A-Za-z0-9_-]{20,100}$/),
});
export type GithubCode = z.infer<typeof githubCodeSchema>;

export const updateGithubAppSchema = z.strictObject({
  linkComments: z.boolean().optional(),
  linkCommits: z.boolean().optional(),
});
export type UpdateGithubApp = z.infer<typeof updateGithubAppSchema>;

export const createGithubSyncSchema = z.strictObject({
  installationId: githubId,
  repositoryId: githubId,
  projectId: z.uuid(),
  direction: githubSyncDirectionSchema,
  /** The owner knows the repository is public: required for one, and what is written here may then be read by anyone. */
  publicConfirmed: z.boolean().optional(),
});
export type CreateGithubSync = z.infer<typeof createGithubSyncSchema>;

export const githubSyncParamsSchema = z.object({ syncId: z.uuid() });
export type GithubSyncParams = z.infer<typeof githubSyncParamsSchema>;

/** The webhook's address holds the workspace: a workspace has one app, and the address is given before the app is. */
export const githubAppWebhookParamsSchema = z.object({ workspaceId: z.uuid() });
export type GithubAppWebhookParams = z.infer<typeof githubAppWebhookParamsSchema>;

/** `GET /api/me/github-account`: `available` is whether the workspace has an app to connect through. */
export const githubAccountSchema = z.object({ available: z.boolean(), login: z.string().nullable() });
export type GithubAccount = z.infer<typeof githubAccountSchema>;

/** Where to send the browser to connect an account. */
export const githubAuthorizeSchema = z.object({ url: z.string() });
export type GithubAuthorize = z.infer<typeof githubAuthorizeSchema>;
