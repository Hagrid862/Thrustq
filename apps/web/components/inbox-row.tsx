'use client';

import { IconAlarm, IconCalendarDue, IconMail, IconMailOpened, IconTrash } from '@tabler/icons-react';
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
import { usePhone } from '../lib/use-phone';
import type { SelectionItemProps } from '../lib/use-selection';
import { Avatar } from './avatar';
import { Icon } from './icon';
import { IconButton } from './icon-button';

type Props = {
  notificationId: string;
  /** The workspace slug of the address: the row's link. */
  workspace: string;
  /** The Inbox's clock (`useInboxClock`), which moves when a snooze ends, so the row stops saying it is snoozed. */
  now: string;
  /** The keyboard selection's props for this row (`useSelection().itemProps`): the roving tab stop, the marks, focus. */
  item: SelectionItemProps;
  /** The person opened the issue from this row (a click, or `Enter`): the Inbox marks it read. Stable. */
  onOpen: (notificationId: string) => void;
  /** What a mouse can do with the row from the row itself; left out while nothing may be changed. Stable. */
  actions?: InboxRowActions;
};

export type InboxRowActions = {
  toggleRead: (notificationId: string) => void;
  snooze: (notificationId: string) => void;
  remove: (notificationId: string) => void;
};

/**
 * One notification of the Inbox (P7, #436), with the anatomy of an issue list's row (`list/issue-row`, 36 px, two lines
 * and 56 px on phones): who did it as a face where a priority stands, the issue ID (or "Initiative" or "Document", #810),
 * the title, then who and what ("Ana commented") and the time. A phone row has the title on the first line and the rest
 * under it. No Figma frame exists, so this follows the list row.
 *
 * Unread has a 6 px dot in the left padding, like a new assignment (D24), and the title in medium weight; a read row is
 * quieter. The dot is decoration: the row's accessible name says "unread", which is what the keyboard selection reads.
 * The title is the row's link, stretched over the row; following it (click or `Enter`) calls `onOpen`. With a mouse,
 * read/unread, snooze and delete come over the end of the row on hover (the keys and the context menu have them too). It
 * reads its own notification, issue and person, so a change to one re-renders one row.
 */
export const InboxRow = memo(function InboxRow(props: Props) {
  const { notificationId, workspace, now, item, onOpen, actions } = props;
  const notification = useRow('notification', notificationId);
  const issue = useIssue(notification?.issue_id);
  const project = useRow('project', issue?.project_id);
  const initiative = useRow('initiative', notification?.initiative_id ?? undefined);
  const document = useRow('document', notification?.document_id ?? undefined);
  const author = useUser(notification?.actor_id);
  const phone = usePhone();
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
  // An issue's ID stays as written under a browser's translation; the words for the other two are translated.
  const translate = issue && project ? 'no' : undefined;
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

  const face = (
    // One slot for the face or the glyph, so what follows starts alike: where an issue row has its priority.
    <span className="flex w-18 shrink-0 justify-center">
      {actor && <Avatar name={who} userId={actor.id} size={phone ? 16 : 18} />}
      {system && (
        <Icon
          as={notification.type === 'reminder' ? IconAlarm : IconCalendarDue}
          className="shrink-0 text-text-secondary"
        />
      )}
    </span>
  );
  const link = (
    <Link
      href={subject.href}
      tabIndex={-1}
      onClick={() => onOpen(notificationId)}
      className={cx(
        "block min-w-0 flex-1 truncate text-body outline-none after:absolute after:inset-0 after:content-['']",
        unread ? 'text-body-medium text-text-primary' : 'text-text-secondary',
      )}
    >
      {title}
    </Link>
  );
  const what = (
    <>
      {!system && <span>{who}</span>}
      {!system && ' '}
      <span>{notificationWhat(notification)}</span>
    </>
  );
  const time = (
    <time
      dateTime={shownAt}
      title={fullDate(shownAt)}
      className="w-col-date shrink-0 whitespace-nowrap text-right text-small text-text-tertiary"
    >
      {inboxTime(shownAt)}
    </time>
  );
  const snoozedMark = snoozed && (
    <span aria-hidden title={`Snoozed until ${timeLabel(new Date(snoozedUntil))}`} data-snoozed="">
      <Icon as={IconAlarm} className="shrink-0 text-text-tertiary" />
    </span>
  );
  const dot = unread && (
    // `New` (components.md): 6 px, `accent/text`, centred in the left padding.
    <span
      aria-hidden
      data-unread-dot=""
      className="pointer-events-none absolute top-1/2 left-13 size-6 -translate-y-1/2 rounded-full bg-accent-text max-md:top-18 max-md:left-5 forced-colors:bg-[CanvasText]"
    />
  );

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
        'group/row relative flex rounded-8 px-16 outline-none',
        phone ? 'h-56 flex-col justify-center gap-2' : 'h-row items-center gap-12 pl-32',
        'transition-colors duration-(--motion-hover-out) ease-(--motion-hover-easing) hover:bg-surface-hover hover:duration-(--motion-hover-in)',
        'data-selected:outline-1 data-selected:-outline-offset-1 data-selected:outline-accent-focus data-selected:outline-solid',
      )}
    >
      {dot}
      {phone ? (
        <>
          <span className="flex min-w-0 items-center gap-8">
            {face}
            {link}
          </span>
          <span className="flex min-w-0 items-center gap-8 text-small text-text-tertiary">
            <span aria-hidden className="w-18 shrink-0" />
            <span className="shrink-0 whitespace-nowrap tabular-nums" translate={translate}>
              {key}
            </span>
            <span className="min-w-0 flex-1 truncate">{what}</span>
            {snoozedMark}
            {time}
          </span>
        </>
      ) : (
        <>
          {face}
          <span className="w-72 shrink-0 truncate text-small text-text-tertiary tabular-nums" translate={translate}>
            {key}
          </span>
          {link}
          {/* The actions end before this text does, so it stays whole under the pointer. */}
          <span className="w-240 shrink-0 truncate text-right text-small text-text-tertiary max-lg:w-160">{what}</span>
          {snoozedMark}
          {time}
          {actions && (
            // Over the end of the row, with a mouse only: a touch screen has them in the row's long-press menu.
            <span className="pointer-events-none absolute inset-y-0 right-8 z-10 hidden items-center bg-surface-hover opacity-0 pointer-fine:flex pointer-fine:group-hover/row:pointer-events-auto pointer-fine:group-hover/row:opacity-100">
              <IconButton
                size="small"
                icon={unread ? IconMailOpened : IconMail}
                label={unread ? 'Mark as read' : 'Mark as unread'}
                tabIndex={-1}
                onClick={() => actions.toggleRead(notificationId)}
              />
              <IconButton
                size="small"
                icon={IconAlarm}
                label="Snooze…"
                tabIndex={-1}
                onClick={() => actions.snooze(notificationId)}
              />
              <IconButton
                size="small"
                icon={IconTrash}
                label="Delete notification"
                tabIndex={-1}
                onClick={() => actions.remove(notificationId)}
              />
            </span>
          )}
        </>
      )}
    </div>
  );
});
