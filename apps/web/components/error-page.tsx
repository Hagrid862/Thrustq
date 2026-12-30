import Link from 'next/link';
import { cx } from '../lib/cx';
import { Button, buttonBase, buttonTones } from './button';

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

const copy: Record<Props['kind'], { title?: string; body: string }> = {
  'not-found': { title: 'Not found', body: "This page doesn't exist, or you don't have access to it." },
  'link-expired': { body: 'This link has expired, send a new one.' },
  'invite-only': { body: 'Thrustq is invite-only for now. Ask someone to invite you.' },
  'app-error': { title: 'Something went wrong', body: 'Reload the page to try again.' },
  'copy-unavailable': {
    title: "Can't open your local copy",
    body: "Thrustq couldn't read its data on this device. Free up storage or allow site data, then try again.",
  },
  'copy-deleted': { title: 'Local copy removed', body: "This device's copy of the workspace was deleted." },
  'app-updated': { title: 'Thrustq was updated', body: 'Reload the page to continue.' },
};

/**
 * `error/page` (components.md, #39), centered in whatever holds it: the content card for `not-found`,
 * the whole window for `app-error` (see `AppError`) and the three states of the local copy (`LocalCopyGate`).
 *
 * `not-found` is also what someone without access sees, so private projects don't leak. Never add
 * "Access denied", an error code or the thing's name.
 */
export function ErrorPage(props: Props) {
  const { title, body } = copy[props.kind];

  return (
    <div
      className={cx(
        'mx-auto flex w-full max-w-480 flex-col items-center gap-12 px-24 py-64 text-center',
        props.className,
      )}
    >
      <div className="flex flex-col gap-12">
        {title && <h1 className="text-section text-text-primary">{title}</h1>}
        <p className="text-reading text-text-secondary">{body}</p>
      </div>
      {props.kind === 'not-found' && (
        // It navigates, so it is a link that looks like the secondary button.
        <Link
          href={props.myIssuesHref ?? '/'}
          className={cx(buttonBase, 'h-button px-12', buttonTones.secondary.enabled)}
        >
          Go to My issues
        </Link>
      )}
      {props.kind === 'link-expired' && <Button onClick={props.onSendNewLink}>Send a new link</Button>}
      {(props.kind === 'app-error' || props.kind === 'copy-deleted' || props.kind === 'app-updated') && (
        <Button onClick={props.onReload}>Reload</Button>
      )}
      {props.kind === 'copy-unavailable' && <Button onClick={props.onRetry}>Try again</Button>}
    </div>
  );
}
