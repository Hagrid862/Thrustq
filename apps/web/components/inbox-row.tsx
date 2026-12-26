'use client';

import { IconAlarm, IconCalendarDue } from '@tabler/icons-react';
import { hasIssueNumber } from '@thrustq/shared';
import Link from 'next/link';
import { memo } from 'react';
import { cx } from '../lib/cx';
import { inboxTime, notificationPhrase, notificationWhat } from '../lib/inbox/describe';
import { isSystemNotification } from '../lib/inbox/filters';
import { timeLabel } from '../lib/inbox/times';
import { commentHash } from '../lib/issue/comment-anchor';
import { issueKey } from '../lib/issue/issue-key';
import { fullDate } from '../lib/list/format-date';
import { routes } from '../lib/routes';
import { personLabel, useIssue, useRow, useUser } from '../lib/store';
import type { SelectionItemProps } from '../lib/use-selection';
import { Avatar } from './avatar';
import { Icon } from './icon';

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
 * One notification of the Inbox (P7, #436), drawn like a row of the issue list (`list/issue-row`, 36 px, 44 on
 * phones): who did it (avatar and name), what ("commented", "assigned you", "mentioned you", "set status to In Review"),
 * the issue ID and title (or "Initiative" or "Document" and its name, #810), and the time on the right. From `md` the
 * person and the ID have columns of one width, so every title starts on one line down the list; a phone row is two
 * lines, 56 px, with a hairline under it. No Figma frame exists, so this follows the list row.
 *
 * Unread has a 6 px dot in the left padding, like a new assignment (D24), and the name and title in the primary color;
 * a read row is quieter. The dot is decoration: the row's accessible name says "unread", which is what the keyboard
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
  // A reminder and a due date have no one behind them: their `actor_id` is the person reading.
  const actor = system ? undefined : author;
  const who = actor ? personLabel(actor) : 'Someone';
  // One still snoozed shows only when the Inbox is asked for them, and says until when. One that came back shows when
  // it did (#704).
  const snoozedUntil = notification.snoozed_until;
  const snoozed = snoozedUntil !== null && snoozedUntil > now;
  const shownAt = snoozedUntil !== null && !snoozed ? snoozedUntil : notification.created_at;
  const unread = notification.read_at === null;
  const summary = [
    notificationPhrase(who, notification),
    `${key}: ${title}`,
    snoozed ? `snoozed until ${timeLabel(new Date(snoozedUntil))}` : unread ? 'unread' : 'read',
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
      data-unread={unread ? '' : undefined}
      className={cx(
        'group/row @container relative flex h-row items-center gap-12 rounded-8 px-16 outline-none',
        // The hairline keeps two-line rows apart.
        'max-md:h-56 max-md:rounded-none max-md:border-b max-md:border-border-default',
        // Two lines on a phone: who did what and when, then the title under them.
        'max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:content-center max-md:gap-y-0',
        'transition-colors duration-(--motion-hover-out) ease-(--motion-hover-easing) hover:bg-surface-hover hover:duration-(--motion-hover-in)',
        'data-selected:bg-surface-selected data-selected:outline-1 data-selected:-outline-offset-1 data-selected:outline-accent-focus data-selected:outline-solid',
      )}
    >
      {unread && (
        // `New` (components.md): 6 px, `accent/text`, centred in the 16 px left padding.
        <span
          aria-hidden
          data-unread-dot=""
          // On a phone beside the avatar's line.
          className="pointer-events-none absolute top-1/2 left-5 size-6 -translate-y-1/2 rounded-full bg-accent-text max-md:top-18 forced-colors:bg-[CanvasText]"
        />
      )}
      <span className="flex w-240 shrink-0 items-center gap-8 text-body max-lg:w-200 max-md:col-start-1 max-md:row-start-1 max-md:w-auto max-md:min-w-0">
        {/* One slot for the face or the glyph, so the words start alike. */}
        <span className="flex w-18 shrink-0 justify-center">
          {actor && <Avatar name={who} userId={actor.id} size={18} />}
          {system && (
            <Icon
              as={notification.type === 'reminder' ? IconAlarm : IconCalendarDue}
              className="shrink-0 text-text-secondary"
            />
          )}
        </span>
        <span className="flex min-w-0 items-baseline gap-4 whitespace-nowrap">
          {!system && (
            <span className={cx('truncate', unread ? 'text-body-medium text-text-primary' : 'text-text-secondary')}>
              {who}
            </span>
          )}
          <span
            className={cx('truncate', system && unread ? 'text-body-medium text-text-primary' : 'text-text-secondary')}
          >
            {notificationWhat(notification)}
          </span>
        </span>
      </span>
      <span className="w-72 shrink-0 truncate text-small text-text-tertiary tabular-nums max-md:hidden">{key}</span>
      <Link
        href={subject.href}
        tabIndex={-1}
        onClick={() => onOpen(notificationId)}
        className={cx(
          "block min-w-0 flex-1 truncate text-body outline-none after:absolute after:inset-0 after:content-['']",
          'max-md:col-span-2 max-md:col-start-1 max-md:row-start-2 max-md:pl-26',
          unread ? 'text-body-medium text-text-primary' : 'text-text-tertiary',
        )}
      >
        {title}
      </Link>
      <time
        dateTime={shownAt}
        title={fullDate(shownAt)}
        className="w-col-date shrink-0 whitespace-nowrap text-right text-small text-text-tertiary max-md:col-start-2 max-md:row-start-1 max-md:w-auto"
      >
        {inboxTime(shownAt)}
      </time>
      {snoozed && (
        <span aria-hidden title={`Snoozed until ${timeLabel(new Date(snoozedUntil))}`} data-snoozed="">
          <Icon as={IconAlarm} className="shrink-0 text-text-tertiary" />
        </span>
      )}
    </div>
  );
});
