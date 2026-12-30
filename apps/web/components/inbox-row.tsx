'use client';

import {
  IconAlarm,
  IconArchive,
  IconBrandGithub,
  IconCalendarDue,
  IconCircleCheck,
  IconCircleX,
  IconGitMerge,
  IconGitPullRequest,
  IconGitPullRequestClosed,
  IconMessageExclamation,
  IconUser,
} from '@tabler/icons-react';
import { hasIssueNumber, type NotificationType, type PullRequestResult, pullRequestDataSchema } from '@thrustq/shared';
import Link from 'next/link';
import { memo, useMemo } from 'react';
import { cx } from '../lib/cx';
import { commentLine } from '../lib/inbox/comment-line';
import { inboxTime, notificationPhrase, notificationWhat } from '../lib/inbox/describe';
import { isSystemNotification } from '../lib/inbox/filters';
import { timeLabel } from '../lib/inbox/times';
import { commentHash } from '../lib/issue/comment-anchor';
import { issueKey } from '../lib/issue/issue-key';
import { fullDate } from '../lib/list/format-date';
import { routes } from '../lib/routes';
import { personLabel, useIssue, useRow, useUser } from '../lib/store';
import type { SelectionItemProps } from '../lib/use-selection';
import { Appear } from './appear';
import { Avatar } from './avatar';
import { Icon } from './icon';
import { listRow } from './list-heading';

/** What stands before a row no person here caused: how the pull request went, or which notice it is. */
const RESULT_ICONS: Record<PullRequestResult, typeof IconUser> = {
  merged: IconGitMerge,
  closed: IconGitPullRequestClosed,
  approved: IconCircleCheck,
  changes_requested: IconMessageExclamation,
  checks_failed: IconCircleX,
};

function systemIcon(type: NotificationType, result: PullRequestResult | undefined) {
  if (type === 'reminder') return IconAlarm;
  if (type === 'due_soon') return IconCalendarDue;
  return result ? RESULT_ICONS[result] : IconGitPullRequest;
}

type Props = {
  notificationId: string;
  /** The workspace slug of the address: the row's link. */
  workspace: string;
  /** The keyboard selection's props for this row (`useSelection().itemProps`): the roving tab stop, the marks, focus. */
  /** The Inbox's clock (`useInboxClock`), which moves when a snooze ends, so the row stops saying it is snoozed. */
  now: string;
  item: SelectionItemProps;
  /** The person opened the issue from this row (a click, or `Enter`): the Inbox marks it read. Stable. */
  onOpen: (notificationId: string) => void;
};

/**
 * One notification of the Inbox (P7, #436), two lines of 56 px: what it is about (the title, then the issue's ID, or
 * "Initiative" or "Document", #810), and under it who did what ("commented", "assigned you", "Status: In Review"), with
 * the words of the comment when there is one. The person's avatar stands before both, the time after them.
 *
 * Unread has a 6 px dot in the left padding, like a new assignment (D24), and a heavier title in the primary color; a
 * read row is quieter. The dot is decoration: the row's accessible name says "unread", which is what the keyboard
 * selection reads. The title is the row's link, stretched over the row; following it (click or `Enter`) calls
 * `onOpen`. It reads its own notification, issue and person, so a change to one re-renders one row.
 */
export const InboxRow = memo(function InboxRow({ notificationId, workspace, now, item, onOpen }: Props) {
  const notification = useRow('notification', notificationId);
  const issue = useIssue(notification?.issue_id);
  const project = useRow('project', issue?.project_id);
  const initiative = useRow('initiative', notification?.initiative_id ?? undefined);
  const document = useRow('document', notification?.document_id ?? undefined);
  const author = useUser(notification?.actor_id);
  const commentId = notification?.comment_id;
  const comment = useRow('comment', notification?.document_id ? undefined : commentId);
  const documentComment = useRow('document_comment', notification?.document_id ? commentId : undefined);
  const body = (comment ?? documentComment)?.body;
  const said = useMemo(() => (body ? commentLine(body) : ''), [body]);
  // The list leaves out what the person can't see; a row that went in the meantime is left out here too.
  if (!notification) return null;
  // What it is about (#810): an issue with its ID, or an initiative or a document with the word for it.
  // The comment's permalink (#695), on an issue or a document.
  const hash = notification.comment_id ? commentHash(notification.comment_id) : '';
  let subject: { key: string; title: string; href: string } | undefined;
  if (issue && project) {
    const key = issueKey(project.prefix, issue);
    subject = {
      key,
      title: issue.title,
      href: `${routes.issue(workspace, hasIssueNumber(issue) ? key : issue.id)}${hash}`,
    };
  } else if (initiative) {
    subject = { key: 'Initiative', title: initiative.name, href: routes.initiative(workspace, initiative.id) };
  } else if (document) {
    subject = { key: 'Document', title: document.title, href: `${routes.document(workspace, document.id)}${hash}` };
  }
  if (!subject) return null;
  const { key, title } = subject;
  const system = isSystemNotification(notification.type);
  const pull = notification.type === 'pull_request' ? pullRequestDataSchema.safeParse(notification.data) : undefined;
  // What was said: a comment's words, or a pull request's title.
  const quoted = pull?.success ? pull.data.title : said;
  // A reminder and a due date have no one behind them: their `actor_id` is the person reading.
  // From GitHub by someone who isn't a connected member: an owner stands in as `actor_id`, and didn't do it.
  const fromGithub = notification.data.via === 'github';
  const actor = system || fromGithub ? undefined : author;
  const who = fromGithub ? (comment?.external_author ?? 'GitHub') : actor ? personLabel(actor) : 'Someone';
  // One still snoozed shows only when the Inbox is asked for them, and says until when. One that came back shows when
  // it did (#704).
  const snoozedUntil = notification.snoozed_until;
  const snoozed = snoozedUntil !== null && snoozedUntil > now;
  const shownAt = snoozedUntil !== null && !snoozed ? snoozedUntil : notification.created_at;
  const unread = notification.read_at === null;
  const archived = notification.archived_at !== null;
  const summary = [
    notificationPhrase(who, notification),
    `${key}: ${title}`,
    snoozed ? `snoozed until ${timeLabel(new Date(snoozedUntil))}` : unread ? 'unread' : 'read',
    ...(archived ? ['archived'] : []),
    fullDate(shownAt),
  ].join(', ');

  return (
    // biome-ignore lint/a11y/useSemanticElements: a labelled row of the list, not a form control group (a `fieldset`).
    <div
      {...item}
      role="group"
      aria-label={summary}
      aria-current={item['data-selected'] === undefined ? undefined : 'true'}
      data-notification-id={notificationId}
      data-motion-key={notificationId}
      data-unread={unread ? '' : undefined}
      className={cx(
        'group/row h-14 outline-none',
        listRow,
        'data-selected:bg-surface-selected data-selected:outline-1 data-selected:-outline-offset-1 data-selected:outline-accent-focus data-selected:outline-solid',
      )}
    >
      <Appear>
        {unread && (
          // `New` (components.md): 6 px, `accent/text`, centred in the 16 px left padding.
          <span
            aria-hidden
            data-unread-dot=""
            className="pointer-events-none absolute top-1/2 left-1.25 size-1.5 -translate-y-1/2 rounded-full bg-accent-text motion-pop"
          />
        )}
      </Appear>
      {actor ? (
        <Avatar name={who} userId={actor.id} size={28} />
      ) : (
        <span
          aria-hidden
          className="flex size-7 shrink-0 items-center justify-center rounded-full bg-surface-pressed text-text-secondary"
        >
          <Icon
            as={fromGithub ? IconBrandGithub : system ? systemIcon(notification.type, pull?.data?.result) : IconUser}
          />
        </span>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex min-w-0 items-baseline gap-2">
          <Link
            href={subject.href}
            tabIndex={-1}
            onClick={() => onOpen(notificationId)}
            className={cx(
              "min-w-0 truncate outline-none after:absolute after:inset-0 after:content-['']",
              unread ? 'text-body-medium text-text-primary' : 'text-body text-text-secondary',
            )}
          >
            {title}
          </Link>
          <span className="shrink-0 whitespace-nowrap text-small text-text-tertiary tabular-nums max-md:hidden">
            {key}
          </span>
        </div>
        <div className="flex min-w-0 items-baseline gap-1 whitespace-nowrap text-small text-text-secondary">
          {!system && <span className="min-w-8 shrink-0 truncate max-md:max-w-[40%]">{who}</span>}
          {/* A status is no verb: a dot keeps it apart from the name. */}
          {notification.type === 'status_changed' && <span aria-hidden>·</span>}
          <span className={cx('min-w-0 truncate', quoted && 'shrink-0')}>{notificationWhat(notification)}</span>
          {quoted && <span className="min-w-0 truncate pl-1 text-text-tertiary">{quoted}</span>}
        </div>
      </div>
      {snoozed && (
        <span aria-hidden title={`Snoozed until ${timeLabel(new Date(snoozedUntil))}`} data-snoozed="">
          <Icon as={IconAlarm} className="shrink-0 text-text-tertiary" />
        </span>
      )}
      <Appear>
        {archived && (
          // Shown only when the Inbox is asked for the archived ones.
          <span aria-hidden title="Archived" data-archived="" className="motion-pop">
            <Icon as={IconArchive} className="shrink-0 text-text-tertiary" />
          </span>
        )}
      </Appear>
      <time
        dateTime={shownAt}
        title={fullDate(shownAt)}
        className="shrink-0 whitespace-nowrap text-right text-small text-text-tertiary tabular-nums"
      >
        {inboxTime(shownAt)}
      </time>
    </div>
  );
});
