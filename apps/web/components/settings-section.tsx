import type { ReactNode, Ref } from 'react';
import { cx } from '../lib/cx';
import { Fold } from './appear';

/** What takes the place of a placeholder or of another state fades in there. */
export const arrival = 'transition-opacity duration-(--lurt-duration-base) starting:opacity-0';

/** A row of a list in a settings tile: 40 px (44 on phones), 8 px corners inside the tile's 16, a fill under the pointer. */
export const settingsRow =
  'flex min-h-menu-item items-center gap-3 rounded-md px-2 motion-state hover:bg-surface-pressed max-md:min-h-11';

/** A button beside a labelled field: in the middle of the field's height, which is 44 px under a finger. */
export const besideField = 'mb-1 pointer-coarse:mb-1.5';

/** The column of a settings page: 760 wide in the middle of the content card, its tiles 8 px apart. */
export function SettingsColumn({ children }: { children: ReactNode }) {
  return <div className={cx(arrival, 'relative mx-auto flex w-full max-w-190 flex-col gap-2')}>{children}</div>;
}

/** Around what stands in a settings page's place of a list: as high as most of the card, so that it is in its middle. */
export const settingsEmpty = 'grid min-h-[70dvh]';

/** The look of a tile: filled, 16 px corners inside the content card's 8 px, no border. */
export const settingsTile = 'flex flex-col rounded-lg bg-surface-group-header p-2 forced-colors:border';

type Props = {
  title: ReactNode;
  /** The heading's id, where something else points at it. */
  headingId: string;
  /** Where the focus goes when the last row of the tile goes. */
  headingRef?: Ref<HTMLHeadingElement>;
  /** Buttons at the end of the heading's line. */
  actions?: ReactNode;
  /** A line under the heading: what the tile is about. */
  description?: ReactNode;
  children?: ReactNode;
  /** The section's name where it is not its heading. */
  label?: string;
  className?: string;
};

/** One part of a settings page: a filled tile with its heading, what it is about and its controls. */
export function SettingsSection({
  title,
  headingId,
  headingRef,
  actions,
  description,
  children,
  label,
  className,
}: Props) {
  return (
    <section aria-label={label} aria-labelledby={label ? undefined : headingId} className={cx(settingsTile, className)}>
      <div className="flex min-h-8 items-center gap-2 pl-2 max-md:min-h-11">
        <h2
          ref={headingRef}
          id={headingId}
          tabIndex={headingRef ? -1 : undefined}
          className="m-0 min-w-0 flex-1 rounded-xs text-body-medium font-semibold text-text-primary"
        >
          {title}
        </h2>
        {actions}
      </div>
      <div className="flex min-w-0 flex-col gap-3 px-2 pt-1 pb-2">
        {description && <p className="m-0 max-w-140 text-small text-text-secondary">{description}</p>}
        {children}
      </div>
    </section>
  );
}

/**
 * A line that comes and goes in a tile (why something is unavailable, what went wrong): it folds open and closed with
 * the gap of the column it is in, so nothing below jumps.
 */
export function SettingsMessage({
  children,
  id,
  role,
  tone = 'muted',
}: {
  /** The message; nothing while there is none. */
  children?: ReactNode;
  id?: string;
  /** `alert` for what went wrong. */
  role?: 'alert' | 'status';
  tone?: 'muted' | 'danger';
}) {
  return (
    <Fold outer="-mt-3" className="pt-3">
      {children ? (
        <p
          id={id}
          role={role}
          className={cx('m-0 text-small', tone === 'danger' ? 'text-danger-text' : 'text-text-tertiary')}
        >
          {children}
        </p>
      ) : null}
    </Fold>
  );
}

/** A setting with its name (and what it means) on the left and its control at the right; on a narrow line, under it. */
export function SettingRow({ name, hint, children }: { name: ReactNode; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-8 flex-wrap items-center justify-between gap-x-6 gap-y-1">
      <div className="flex min-w-0 flex-1 basis-40 flex-col">
        <span className="text-body text-text-primary">{name}</span>
        {hint && <span className="text-small text-text-tertiary">{hint}</span>}
      </div>
      {children}
    </div>
  );
}
