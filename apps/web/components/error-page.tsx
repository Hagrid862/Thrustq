import {
  IconAlertTriangle,
  IconDatabaseOff,
  IconLinkOff,
  IconLock,
  IconMapSearch,
  IconRefresh,
  IconTrash,
  type Icon as TablerIcon,
} from '@tabler/icons-react';
import Link from 'next/link';
import { cx } from '../lib/cx';
import { Button, buttonBase, buttonTones } from './button';
import { EmptyGlyph } from './empty-glyph';

/** Each Figma `error/page` `Kind`, with what its action needs. */
type Props = { className?: string } & (
  | {
      kind: 'not-found';
      /** Where "Go to My issues" leads. My issues is the start page. */
      myIssuesHref?: string;
    }
  | { kind: 'link-expired'; onSendNewLink: () => void }
  | { kind: 'invite-only' }
  | { kind: 'app-error'; onReload: () => void }
  | { kind: 'copy-unavailable'; onRetry: () => void }
  | { kind: 'copy-deleted' | 'app-updated'; onReload: () => void }
);

const icons: Record<Props['kind'], TablerIcon> = {
  'not-found': IconMapSearch,
  'link-expired': IconLinkOff,
  'invite-only': IconLock,
  'app-error': IconAlertTriangle,
  'copy-unavailable': IconDatabaseOff,
  'copy-deleted': IconTrash,
  'app-updated': IconRefresh,
};

const copy: Record<Props['kind'], { title: string; body: string }> = {
  'not-found': { title: 'Not found', body: "This page doesn't exist, or you don't have access to it." },
  'link-expired': { title: 'This link has expired', body: 'Send a new one to sign in.' },
  'invite-only': { title: 'Thrustq is invite-only for now', body: 'Ask someone to invite you.' },
  'app-error': { title: 'Something went wrong', body: 'Reload the page to try again.' },
  'copy-unavailable': {
    title: "Can't open your local copy",
    body: "Thrustq couldn't read its data on this device. Free up storage or allow site data, then try again.",
  },
  'copy-deleted': { title: 'Local copy removed', body: "This device's copy of the workspace was deleted." },
  'app-updated': { title: 'Thrustq was updated', body: 'Reload the page to continue.' },
};

/** The one way on: a button of the app's size, as an empty state's, with a 36 px target on a phone. */
const action = 'h-button px-12 max-md:min-h-36';

/**
 * `error/page` (components.md, #39), centered in whatever holds it: the content card for `not-found`,
 * the whole window for `app-error` (see `AppError`) and the three states of the local copy (`LocalCopyGate`).
 * It is built like an empty state: the same glyph, type sizes and button.
 *
 * `not-found` is also what someone without access sees, so private projects don't leak. Never add
 * "Access denied", an error code or the thing's name.
 */
export function ErrorPage(props: Props) {
  const { title, body } = copy[props.kind];

  return (
    <div
      className={cx(
        'mx-auto flex w-full max-w-408 flex-col items-center gap-16 px-24 py-48 text-center',
        props.className,
      )}
    >
      <EmptyGlyph icon={icons[props.kind]} />
      <div className="flex flex-col gap-4 text-balance">
        <h1 className="text-body-medium text-text-primary">{title}</h1>
        <p className="text-body text-text-tertiary">{body}</p>
      </div>
      {props.kind === 'not-found' && (
        // It navigates, so it is a link that looks like the primary button.
        <Link href={props.myIssuesHref ?? '/'} className={cx(buttonBase, action, buttonTones.primary.enabled)}>
          Go to My issues
        </Link>
      )}
      {props.kind === 'link-expired' && (
        <Button variant="primary" className={action} onClick={props.onSendNewLink}>
          Send a new link
        </Button>
      )}
      {(props.kind === 'app-error' || props.kind === 'copy-deleted' || props.kind === 'app-updated') && (
        <Button variant="primary" className={action} onClick={props.onReload}>
          Reload
        </Button>
      )}
      {props.kind === 'copy-unavailable' && (
        <Button variant="primary" className={action} onClick={props.onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}
