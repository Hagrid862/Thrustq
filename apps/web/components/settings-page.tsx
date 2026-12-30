import type { ReactNode } from 'react';
import { cx } from '../lib/cx';
import { arrival } from './settings-section';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { SkeletonList } from './skeleton-list';

/**
 * The content of a settings page (the list of the pages is the sidebar, `SettingsSidebar`): the whole card up to 1760 px,
 * the same on every page, so that nothing shifts from one to the next. It is a container: what is in it lays itself out by its
 * width, not the window's.
 */
export function SettingsPageColumn({ children }: { children: ReactNode }) {
  return (
    <div className="@container mx-auto w-full max-w-440">
      <div className={cx(arrival, 'relative flex flex-col gap-2')}>{children}</div>
    </div>
  );
}

/**
 * The tiles of a settings page in two columns where there is room for both, else one under the other: `children`, then
 * `side`. A column with nothing in it leaves the other the whole width.
 */
export function SettingsColumns({ children, side }: { children: ReactNode; side: ReactNode }) {
  const column = '@container flex min-w-0 flex-1 flex-col gap-2 empty:hidden';
  return (
    <div className="flex flex-col gap-2 @min-[60rem]:flex-row @min-[60rem]:items-start">
      {/* The basis only counts side by side: under each other it would be a height. */}
      <div className={cx(column, '@max-[60rem]:flex-none')}>{children}</div>
      <div className={cx(column, '@max-[60rem]:flex-none')}>{side}</div>
    </div>
  );
}

/** A settings page before the local copy has said who the person is. */
export function SettingsPlaceholder({ title }: { title: string }) {
  return (
    <>
      <ShellHeader title={title} />
      <ShellContent>
        <SettingsPageColumn>
          <SkeletonList />
        </SettingsPageColumn>
      </ShellContent>
    </>
  );
}
