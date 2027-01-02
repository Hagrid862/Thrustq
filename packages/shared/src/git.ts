import { z } from 'zod';
import { workflowStatusSchema } from './issue-status.js';
import { timestampSchema } from './sync/types.js';

// The GitHub integration (#693): a repository webhook that links pull requests and commits to issues and moves their
// status, and the branch name a person copies from an issue. The guide is docs/guides/github.md.
//
// The settings (the integration, the team rules and the branch format) are changed through plain endpoints, online. Two
// things sync: the links of an issue (`issue_git_link`) and the workspace's branch format (`git_settings`).

export const gitLinkKindSchema = z.enum(['pull_request', 'commit']);
export type GitLinkKind = z.infer<typeof gitLinkKindSchema>;

/**
 * How a pull request or commit relates to the issue. `closes`: merging it finishes the issue. `contributes`: it moves
 * the issue along, but merging it does not apply the "merged" status. `related`: only a link, never a status change.
 */
export const gitLinkRelationSchema = z.enum(['closes', 'contributes', 'related']);
export type GitLinkRelation = z.infer<typeof gitLinkRelationSchema>;

/**
 * A pull request is `draft`, `open`, `in_review`, `merged` or `closed` (without a merge). A commit is `pushed` until it
 * reaches the repository's default branch, then `merged`.
 */
export const gitLinkStateSchema = z.enum(['draft', 'open', 'in_review', 'merged', 'closed', 'pushed']);
export type GitLinkState = z.infer<typeof gitLinkStateSchema>;

/** What the reviews of an open pull request amount to: somebody asks for changes, or somebody approved and nobody does. */
export const gitReviewStateSchema = z.enum(['approved', 'changes_requested']);
export type GitReviewState = z.infer<typeof gitReviewStateSchema>;

/** The CI checks and commit statuses of a pull request's newest commit, taken together. */
export const gitChecksStateSchema = z.enum(['pending', 'success', 'failure']);
export type GitChecksState = z.infer<typeof gitChecksStateSchema>;

// ---------------------------------------------------------------------------------------------------------------------
// Status automation, per team.

/** The moments of a pull request a team can attach a status to, in the order a pull request goes through them. */
export const gitAutomationEvents = ['draft', 'open', 'review', 'merged'] as const;
export type GitAutomationEvent = (typeof gitAutomationEvents)[number];

/** The status to set at a moment, or `none` to leave the issue as it is. */
export const gitStatusRuleSchema = z.union([workflowStatusSchema, z.literal('none')]);
export type GitStatusRule = z.infer<typeof gitStatusRuleSchema>;

/** What a team has before an owner changes it: Linear's defaults, plus In Review when a review is asked for. */
export const DEFAULT_GIT_AUTOMATION: Readonly<Record<GitAutomationEvent, GitStatusRule>> = {
  draft: 'none',
  open: 'in_progress',
  review: 'in_review',
  merged: 'done',
};

export const GIT_BRANCH_RULES_MAX = 20;
export const GIT_BRANCH_PATTERN_MAX_LENGTH = 255;

/**
 * A rule for pull requests into some branches. `pattern` is a branch name in which `*` stands for any characters,
 * `/` included: `main`, `release/*`. A moment that is `null` keeps the team's rule.
 */
export const gitBranchRuleSchema = z.strictObject({
  pattern: z.string().trim().min(1).max(GIT_BRANCH_PATTERN_MAX_LENGTH),
  draft: gitStatusRuleSchema.nullable(),
  open: gitStatusRuleSchema.nullable(),
  review: gitStatusRuleSchema.nullable(),
  merged: gitStatusRuleSchema.nullable(),
});
export type GitBranchRule = z.infer<typeof gitBranchRuleSchema>;

/** `GET` and `PUT /api/teams/{teamId}/git-automation`. The first branch rule whose pattern matches is used. */
export const gitAutomationSchema = z.strictObject({
  draft: gitStatusRuleSchema,
  open: gitStatusRuleSchema,
  review: gitStatusRuleSchema,
  merged: gitStatusRuleSchema,
  branchRules: z
    .array(gitBranchRuleSchema)
    .max(GIT_BRANCH_RULES_MAX)
    .refine(
      (rules) => new Set(rules.map((rule) => rule.pattern)).size === rules.length,
      'Each branch can be listed once',
    ),
});
export type GitAutomation = z.infer<typeof gitAutomationSchema>;

/**
 * Whether `branch` matches `pattern`. Only `*` is special. It walks both strings once per `*` at most, so no pattern an
 * owner writes can make the server spin, which a regular expression could.
 */
export function branchMatches(pattern: string, branch: string): boolean {
  let p = 0;
  let b = 0;
  let star = -1;
  let after = 0;
  while (b < branch.length) {
    if (pattern[p] === '*') {
      star = p++;
      after = b;
    } else if (pattern[p] === branch[b]) {
      p++;
      b++;
    } else if (star >= 0) {
      p = star + 1;
      b = ++after;
    } else {
      return false;
    }
  }
  while (pattern[p] === '*') p++;
  return p === pattern.length;
}

/** The team's rule for a pull request into `branch` at `event`. */
export function gitStatusFor(
  automation: GitAutomation,
  event: GitAutomationEvent,
  branch: string | null,
): GitStatusRule {
  const rule = branch === null ? undefined : automation.branchRules.find((r) => branchMatches(r.pattern, branch));
  return rule?.[event] ?? automation[event];
}

// ---------------------------------------------------------------------------------------------------------------------
// The integration of a workspace.

/** The largest webhook delivery the server reads. A larger one is refused before it is looked at. */
export const GITHUB_WEBHOOK_MAX_BYTES = 5 * 1024 * 1024;

export const githubIntegrationSchema = z.object({
  id: z.uuid(),
  /** The payload URL to give GitHub. */
  webhookUrl: z.string(),
  /** The URL to give a GitLab project or group webhook. */
  gitlabWebhookUrl: z.string(),
  /** Whether commits pushed with a magic word and an issue ID are linked. */
  linkCommits: z.boolean(),
  /** When GitHub or GitLab last sent a delivery with a valid signature or token, or `null`. */
  lastDeliveryAt: timestampSchema.nullable(),
  /**
   * Deliveries are refused because the owner who was shown the secret is no longer an owner of the workspace. Rotating
   * the secret makes the integration work again.
   */
  paused: z.boolean(),
  createdAt: timestampSchema,
});
export type GithubIntegration = z.infer<typeof githubIntegrationSchema>;

/** `GET /api/integrations/github`: `null` while the workspace has none. */
export const githubIntegrationStateSchema = z.object({ integration: githubIntegrationSchema.nullable() });
export type GithubIntegrationState = z.infer<typeof githubIntegrationStateSchema>;

/** The answer of the create and of the rotation: the only times the secret and GitLab's token are shown. */
export const githubIntegrationWithSecretSchema = z.object({
  integration: githubIntegrationSchema,
  secret: z.string(),
  /** The "Secret token" of a GitLab webhook. It is made from the secret, and changes with it. */
  gitlabToken: z.string(),
});
export type GithubIntegrationWithSecret = z.infer<typeof githubIntegrationWithSecretSchema>;

export const updateGithubIntegrationSchema = z.strictObject({ linkCommits: z.boolean() });
export type UpdateGithubIntegration = z.infer<typeof updateGithubIntegrationSchema>;

export const githubWebhookParamsSchema = z.object({ integrationId: z.uuid() });
export type GithubWebhookParams = z.infer<typeof githubWebhookParamsSchema>;

/** What GitHub gets back. The same for every valid delivery, so it says nothing about which issues exist. */
export const githubWebhookAnswerSchema = z.object({ status: z.literal('ok') });
export type GithubWebhookAnswer = z.infer<typeof githubWebhookAnswerSchema>;

export const gitAutomationParamsSchema = z.object({ teamId: z.uuid() });
export type GitAutomationParams = z.infer<typeof gitAutomationParamsSchema>;

// ---------------------------------------------------------------------------------------------------------------------
// The branch name of an issue.

export const DEFAULT_GIT_BRANCH_FORMAT = '{username}/{key}-{title}';
export const GIT_BRANCH_FORMAT_MAX_LENGTH = 100;
const BRANCH_VARIABLES = ['{username}', '{key}', '{title}'] as const;

/**
 * A branch name format. It must hold `{key}`, set apart from letters, digits and the other variables, or a branch made
 * from it would not link; besides the variables only letters, digits and `. _ / -` are allowed, all safe in a git
 * branch name and in a shell.
 */
export const gitBranchFormatSchema = z
  .string()
  .trim()
  .min(1)
  .max(GIT_BRANCH_FORMAT_MAX_LENGTH)
  .refine((value) => value.includes('{key}'), 'Must contain {key}')
  .refine(
    (value) => !/[A-Za-z0-9}]\{key\}|\{key\}[A-Za-z0-9{]/.test(value),
    'Separate {key} from what is around it with . _ / or -',
  )
  .refine(
    (value) =>
      /^[A-Za-z0-9._/-]*$/.test(BRANCH_VARIABLES.reduce((rest, variable) => rest.replaceAll(variable, ''), value)),
    'Only letters, digits, . _ / - and the variables {username}, {key} and {title}',
  );

export const updateGitSettingsSchema = z.strictObject({ branchFormat: gitBranchFormatSchema });
export type UpdateGitSettings = z.infer<typeof updateGitSettingsSchema>;

export const gitSettingsSchema = z.object({ branchFormat: z.string() });
export type GitSettings = z.infer<typeof gitSettingsSchema>;

/** The longest part of a branch name taken from a title. */
const TITLE_SLUG_MAX_LENGTH = 48;
const USERNAME_SLUG_MAX_LENGTH = 32;

/** Lowercase ASCII words joined by `-`: what of a text fits in a branch name. */
function slug(text: string, max: number): string {
  return (
    text
      .normalize('NFKD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .replace(/ł/g, 'l')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+/, '')
      // A branch name links every issue ID in it, so a title must not make one: "after WEB-12", or "API 2", cut or whole.
      // Joined before the cut, which would leave "web-1" of "web-123".
      .replace(/(?<![a-z0-9])([a-z]{2,5})-(?=[0-9])/g, '$1')
      .slice(0, max)
      .replace(/-+$/, '')
  );
}

/** The branch name of an issue in `format`. A part with nothing to fill it leaves no stray separator behind. */
export function gitBranchName(
  format: string,
  values: { key: string; title: string; name: string | null; email: string },
): string {
  const username =
    slug(values.name ?? '', USERNAME_SLUG_MAX_LENGTH) ||
    slug(values.email.split('@')[0] ?? '', USERNAME_SLUG_MAX_LENGTH);
  return (
    format
      .replaceAll('{username}', username)
      .replaceAll('{key}', values.key.toLowerCase())
      .replaceAll('{title}', slug(values.title, TITLE_SLUG_MAX_LENGTH))
      .replace(/\.{2,}/g, '.')
      .replace(/-{2,}/g, '-')
      .replace(/-?\/[-./]*/g, '/')
      .replace(/^[-./]+|[-./]+$/g, '')
      // Git takes no part of a branch name that ends in `.lock`.
      .replace(/\.lock(?=\/|$)/g, '-lock')
  );
}
