import type { ReactNode } from 'react';
import { cx } from '../lib/cx';
import { tallButtonsOnPhone } from './header-button';

/** The surface of one section of a settings page: every setting stands on one. */
export const settingsCard = 'rounded-12 border border-transparent bg-surface-raised p-16 shadow-card';
/** A section with its heading, text and controls, one under the other. */
export const settingsSection = `${settingsCard} flex flex-col gap-12`;

const railLink = 'flex h-28 shrink-0 items-center rounded-8 px-8 text-body -outline-offset-2';
const railIdle = 'text-text-secondary hover:bg-surface-hover';

/** The sections of one long settings page, as links down to them. From `xl`, where there is room beside the column. */
function SectionsNav({ sections }: { sections: readonly { id: string; label: string }[] }) {
  return (
    <nav
      aria-label="On this page"
      className="hidden w-180 xl:sticky xl:top-16 xl:col-start-1 xl:row-start-1 xl:flex xl:flex-col xl:gap-2 xl:self-start xl:justify-self-end"
    >
      {sections.map((section) => (
        <a key={section.id} href={`#${section.id}`} className={cx(railLink, railIdle)}>
          {section.label}
        </a>
      ))}
    </nav>
  );
}

/**
 * Every settings page: one centred column with its sections on surfaces, up to 760 wide (`wide`, 960, for a table with
 * many columns), and beside it, on a long page, its sections (`sections`). The other settings pages are in the sidebar
 * (`SettingsSidebar`), not here.
 */
export function SettingsLayout({
  sections,
  wide,
  children,
}: {
  sections?: readonly { id: string; label: string }[];
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={cx(
        'grid min-h-full justify-center gap-x-24 gap-y-16 p-16 max-md:p-12',
        wide ? 'grid-cols-[minmax(0,960px)]' : 'grid-cols-[minmax(0,760px)]',
        sections && 'xl:grid-cols-[minmax(180px,1fr)_minmax(0,760px)_minmax(0,1fr)]',
      )}
    >
      {sections && <SectionsNav sections={sections} />}
      <div
        className={cx('flex min-w-0 flex-col gap-16', sections && 'xl:col-start-2 xl:row-start-1', tallButtonsOnPhone)}
      >
        {children}
      </div>
    </div>
  );
}
