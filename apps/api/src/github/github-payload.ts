import { z } from 'zod';

// What is read of a GitHub delivery. Everything else in it is dropped, and a delivery that doesn't have this shape
// changes nothing. The strings are GitHub's users' text: cut to a length, and without the NUL that PostgreSQL refuses.

const text = (max: number) => z.string().transform((value) => value.replaceAll('\u0000', '').slice(0, max));

/** A link the web app shows. A signed delivery is still anybody's who holds the secret, so no `javascript:`. */
const webUrl = z
  .string()
  .max(2000)
  .refine((value) => /^https?:\/\//i.test(value) && !value.includes('\u0000') && URL.canParse(value));

const repository = z.object({ full_name: text(200), default_branch: text(255), private: z.boolean().optional() });

/** What GitHub says someone is to the repository: `OWNER`, `MEMBER`, `COLLABORATOR`, `CONTRIBUTOR`, `NONE` and so on. */
const association = z.string().optional();

const pullRequest = z.object({
  number: z.int().positive().max(2_147_483_647),
  title: text(1000),
  body: text(100_000).nullable(),
  state: z.enum(['open', 'closed']),
  draft: z.boolean().optional(),
  /** Missing from the pull request of a review event, which has `merged_at`. */
  merged: z.boolean().nullish(),
  merged_at: z.string().nullable().optional(),
  html_url: webUrl,
  updated_at: z.iso.datetime({ offset: true }),
  user: z.object({ login: text(100) }).nullable(),
  author_association: association,
  /** `repo` is where the branch is: a fork, or `null` once that fork is deleted. */
  head: z.object({ ref: text(255), repo: z.object({ full_name: text(200) }).nullish() }),
  base: z.object({ ref: text(255) }),
  requested_reviewers: z.array(z.unknown()).optional(),
  requested_teams: z.array(z.unknown()).optional(),
});

/** The events `pull_request` and `pull_request_review`. */
export const pullRequestEventSchema = z.object({
  action: z.string(),
  pull_request: pullRequest,
  repository,
  /** A review event's review. `state` is `approved`, `changes_requested` or `commented`. */
  review: z
    .object({
      id: z.int().optional(),
      state: z.string().optional(),
      user: z.object({ login: text(100) }).nullable(),
      author_association: association,
    })
    .optional(),
});
export type PullRequestEvent = z.infer<typeof pullRequestEventSchema>;

const commit = z.object({
  id: z.string().regex(/^[0-9a-f]{7,64}$/i),
  message: text(20_000),
  url: webUrl,
  author: z.object({ name: text(100).optional(), username: text(100).optional() }).optional(),
});
export type PushedCommit = z.infer<typeof commit>;

export const pushEventSchema = z.object({
  ref: text(300),
  deleted: z.boolean().optional(),
  repository,
  // Each commit is read on its own, so one that can't be read doesn't lose the others.
  commits: z.array(z.unknown()).optional(),
});
export type PushEvent = z.infer<typeof pushEventSchema>;

export const pushedCommitSchema = commit;
