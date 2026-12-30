import { z } from 'zod';
import { type PullRequestEvent, type PushEvent, pullRequestEventSchema, pushEventSchema } from './github-payload.js';

// GitLab's "Merge Request Hook" and "Push Hook", read into the shapes of GitHub's `pull_request` and `push`, so linking
// and status automation have one set of rules (`github-events.service.ts`). A merge request is a pull request.

const project = z.object({
  // A GitLab project is always in a namespace, and an http URL has a host: so the stored name has two slashes or more.
  path_with_namespace: z.string().regex(/^[^/]+(\/[^/]+)+$/),
  web_url: z.url({ protocol: /^https?$/ }),
  default_branch: z.string().nullish(),
  /** 0 private, 10 internal (anyone signed in to the server), 20 public. */
  visibility_level: z.number().nullish(),
});

const person = z.object({ id: z.number().nullish(), username: z.string().nullish() });

const mergeRequest = z.object({
  user: person.nullish(),
  project,
  object_attributes: z.object({
    iid: z.number(),
    title: z.string(),
    description: z.string().nullish(),
    state: z.string(),
    action: z.string().nullish(),
    draft: z.boolean().nullish(),
    work_in_progress: z.boolean().nullish(),
    source_branch: z.string(),
    target_branch: z.string(),
    /** `null` once the fork it came from is gone. */
    source_project_id: z.number().nullish(),
    target_project_id: z.number(),
    author_id: z.number().nullish(),
    url: z.string(),
    updated_at: z.string(),
  }),
  reviewers: z.array(z.unknown()).nullish(),
  changes: z.object({ reviewers: z.unknown().optional() }).nullish(),
});

/** The repository as it is shown and stored: with the host, so it is never taken for a GitHub repository. */
const repositoryName = (of: z.infer<typeof project>) => `${new URL(of.web_url).host}/${of.path_with_namespace}`;

const repositoryOf = (of: z.infer<typeof project>) => ({
  full_name: repositoryName(of),
  default_branch: of.default_branch ?? '',
  private: of.visibility_level === 0,
});

/** GitLab writes times as `2026-01-01 12:00:00 UTC`, `… +0100` or ISO 8601, by version and event. */
function isoTime(value: string): string | null {
  const at = new Date(
    value
      .replace(/ UTC$/, 'Z')
      .replace(/^(\d{4}-\d\d-\d\d) /, '$1T')
      .replace(/ (?=[+-]\d\d)/, ''),
  );
  return Number.isNaN(at.getTime()) ? null : at.toISOString();
}

export interface MergeRequestEvent {
  readonly event: PullRequestEvent;
  /** Someone other than the author approved it. */
  readonly reviewed: boolean;
}

export function readMergeRequest(payload: unknown): MergeRequestEvent | null {
  const parsed = mergeRequest.safeParse(payload);
  if (!parsed.success) return null;
  const { user, project: of, object_attributes: mr, reviewers, changes } = parsed.data;
  const repository = repositoryOf(of);
  const isAuthor = user?.id != null && user.id === mr.author_id;
  const approved = mr.action === 'approved' || mr.action === 'approval';
  const asked = reviewers ?? [];
  let action = mr.action ?? 'update';
  // As GitHub names them: a merge closes the pull request, and taking the last reviewer off removes the request.
  if (action === 'merge') action = 'closed';
  else if (changes?.reviewers !== undefined && asked.length === 0) action = 'review_request_removed';
  const fork = mr.source_project_id !== mr.target_project_id;
  const event = pullRequestEventSchema.safeParse({
    action,
    repository,
    // Shaped as GitHub's review event, so an approval is told of like any other.
    ...(approved &&
      !isAuthor && { review: { state: 'approved', user: user?.username ? { login: user.username } : null } }),
    pull_request: {
      number: mr.iid,
      title: mr.title,
      body: mr.description ?? '',
      state: mr.state === 'closed' || mr.state === 'merged' ? 'closed' : 'open',
      draft: mr.draft ?? mr.work_in_progress ?? false,
      merged: mr.state === 'merged',
      html_url: mr.url,
      updated_at: isoTime(mr.updated_at),
      // GitLab names who did this, not the author: the name is known only when they are one.
      user: isAuthor && user?.username ? { login: user.username } : null,
      head: {
        ref: mr.source_branch,
        repo: { full_name: fork ? `fork:${mr.source_project_id}` : repository.full_name },
      },
      base: { ref: mr.target_branch },
      requested_reviewers: asked,
    },
  });
  if (!event.success) return null;
  return { event: event.data, reviewed: approved && !isAuthor };
}

const pushed = z.object({
  ref: z.string(),
  after: z.string().nullish(),
  project,
  commits: z.array(z.unknown()).nullish(),
});

export function readGitlabPush(payload: unknown): PushEvent | null {
  const parsed = pushed.safeParse(payload);
  if (!parsed.success) return null;
  const { ref, after, project: of, commits } = parsed.data;
  const event = pushEventSchema.safeParse({
    ref,
    deleted: /^0+$/.test(after ?? ''),
    repository: repositoryOf(of),
    commits: commits ?? [],
  });
  return event.success ? event.data : null;
}
