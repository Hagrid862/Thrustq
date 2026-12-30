import { type PullRequestResult, pullRequestDataSchema } from '@thrustq/shared';
import type { Transaction } from '../../database/database.js';
import { createNotifications } from './notify.js';

// The event source of the Inbox's `pull_request` notifications. Whatever learns how a linked pull request went (the
// GitHub and GitLab webhooks today, an app that reads checks and reviews tomorrow) calls `notifyPullRequestResult`
// once per linked issue, in its own transaction, and records the ids it returns with `recordNotifications` beside its
// other changes. Who may be told, and their switches, are `createNotifications`'s rules, so a private project's pull
// requests reach only those who can see it.

/** The longest title kept in a notification. */
const TITLE_MAX = 500;

export interface PullRequestResultEvent {
  readonly workspaceId: string;
  readonly issueId: string;
  /** The project the issue is in now. */
  readonly projectId: string;
  readonly result: PullRequestResult;
  /** `owner/name`. */
  readonly repository: string;
  readonly number: number;
  readonly title: string;
  /**
   * Names this one happening, so a delivery sent again tells nobody twice: the same key for the same issue and person
   * writes nothing.
   */
  readonly key: string;
  /** The member who did it, when the source knows: they are not told. */
  readonly actorId?: string;
}

/** Makes the notifications of one result and returns their ids (none when nobody is to be told). */
export function notifyPullRequestResult(tx: Transaction, event: PullRequestResultEvent): Promise<string[]> {
  const { result, repository, number } = event;
  const data = pullRequestDataSchema.parse({ result, repository, number, title: event.title.slice(0, TITLE_MAX) });
  return createNotifications(
    // No person here made the change: with `system`, each recipient stands as `actor_id`.
    { tx, actor: { userId: event.actorId ?? '', workspaceId: event.workspaceId } },
    {
      issueId: event.issueId,
      projectId: event.projectId,
      type: 'pull_request',
      data,
      system: true,
      once: event.key,
      except: event.actorId,
    },
  );
}
