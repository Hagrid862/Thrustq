import type { ReactNode } from 'react';
import { cx } from '../lib/cx';
import { type ShortcutId, shortcuts } from '../lib/shortcuts/definitions';
import { ShortcutKeys } from './shortcut-keys';

type Props = {
  /** The one release note or fact about the step in the "New" strip (prototypes.md, #29, point 11). */
  changelog: string;
  headline: string;
  body: string;
  /** Figma `Preview`: `AuthProductPreview` for `product`. `email` (#174) and `invitation` (#99) come with their screens. */
  preview: ReactNode;
  className?: string;
};

/** The three hints at the bottom: the keyboard is what Thrustq is about. */
const hints: ShortcutId[] = ['create-issue', 'search', 'command-menu'];

/**
 * `auth/brand-panel` (components.md, auth components): the right side of every desktop auth screen. The Shell C
 * card look (`surface/panel`, `border/default`, `radius/12`, padding 48) on a 48 px grid of `border/default` lines with
 * one blurred `surface/selected` glow; both are decorative. A "New" strip on top, the preview in the middle, the
 * headline, body and three shortcut hints at the bottom.
 */
export function AuthBrandPanel({ changelog, headline, body, preview, className }: Props) {
  return (
    <section
      aria-label="About Thrustq"
      className={cx(
        'relative isolate flex flex-col gap-48 overflow-hidden rounded-12 border border-border-default bg-surface-panel p-48',
        className,
      )}
    >
      <div aria-hidden className="auth-grid absolute inset-0 -z-10" />
      <div
        aria-hidden
        className="absolute -top-160 -right-160 -z-10 size-480 rounded-full bg-surface-selected blur-3xl"
      />
      <p className="flex items-center gap-8 self-start rounded-full bg-surface-raised py-4 pr-12 pl-4 text-small text-text-secondary">
        <span className="rounded-full bg-surface-selected px-8 text-small-medium text-accent-text">New</span>
        {changelog}
      </p>
      <div className="flex min-h-0 flex-1 items-center justify-center">{preview}</div>
      <div className="flex flex-col gap-12">
        <h2 className="text-issue-title text-text-primary">{headline}</h2>
        <p className="text-reading text-text-secondary">{body}</p>
        <ul className="mt-12 flex flex-wrap gap-x-24 gap-y-8">
          {hints.map((id) => (
            <li key={id} className="flex items-center gap-8 text-small text-text-secondary">
              <ShortcutKeys shortcut={id} />
              {shortcuts[id].label}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
