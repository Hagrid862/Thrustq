import {
  IconAlertTriangle,
  IconArchive,
  IconCircleDashed,
  IconCloudOff,
  IconFileText,
  IconFilterOff,
  IconInbox,
  IconLayoutList,
  IconPlus,
  IconRefresh,
  IconTag,
  IconTemplate,
  IconTrash,
  IconUserCircle,
  IconUsers,
  type Icon as TablerIcon,
} from '@tabler/icons-react';
import { type ReactNode, useEffect } from 'react';
import { announce } from '../lib/announce';
import { cx } from '../lib/cx';
import { Button } from './button';
import { EmptyGlyph } from './empty-glyph';
import { Icon } from './icon';

/** Each Figma `empty/state` `Kind`, with the handler of its one action where it has one. */
type Props = { className?: string } & (
  | { kind: 'project' | 'cycle'; onCreateIssue: () => void }
  /**
   * The Triage project right after the workspace was created. Create project (#181) shows only with a handler: it is
   * for owners, so whoever can't create a project never sees the button. Create issue comes with #105.
   */
  | { kind: 'first-run'; onCreateIssue?: () => void; onCreateProject?: () => void }
  /** `sentence` for a page that lists something other than issues. */
  | { kind: 'no-results'; onClearFilters: () => void; sentence?: string }
  /** A page whose data isn't on this device and can't be fetched now (#189): offline, or sync failed. Not in Figma. */
  | { kind: 'offline' }
  /**
   * `onReload` reloads the page, or does what `action` names instead. `sentence` says more than the default one;
   * `pending` while the action is being tried.
   */
  | { kind: 'load-error'; onReload: () => void; action?: string; sentence?: string; pending?: boolean }
  /** A saved view with no issue in it: its project was lost, or nothing matches yet (F19). No action. */
  | { kind: 'view-empty' }
  /** The Inbox with nothing in it (#436): "You're all caught up.", no action. Not in Figma. */
  | {
      kind:
        | 'my-issues'
        | 'my-created'
        | 'my-subscribed'
        | 'my-activity'
        | 'no-team'
        | 'inbox'
        | 'cycles'
        | 'triage'
        | 'archive'
        | 'trash';
    }
  /** A list the person adds to, with the page's own create control where they may add. */
  | { kind: 'labels' | 'templates' | 'documents'; create?: ReactNode }
);

/** What each kind says: a short title, then one line on why it is empty or what to do. */
const texts: Record<Props['kind'], readonly [title: string, hint: string]> = {
  project: ['No issues yet', 'Create the first issue of this list.'],
  cycle: ['No issues in this cycle yet', 'Create one here, or add an issue to the cycle from its properties.'],
  cycles: ['This team has no cycles', 'An owner can turn them on in team settings.'],
  'first-run': [
    'No issues yet',
    'Create your first issue, or a project to group work. You can invite your team from the sidebar.',
  ],
  'view-empty': ['No issues in this view', 'Issues that match its filters show here.'],
  'my-issues': ['Nothing assigned to you', 'Issues assigned to you show here.'],
  'my-created': ['You haven’t created an issue yet', 'Issues you create show here.'],
  'my-subscribed': ['You aren’t subscribed to any issue', 'Subscribe to an issue to follow it from here.'],
  'my-activity': ['No activity yet', 'Issues you change or comment on show here.'],
  inbox: ["You're all caught up", 'New notifications show here.'],
  archive: ['Nothing is archived', 'Archived issues and projects show here.'],
  trash: ['The trash is empty', 'Deleted issues wait here for 30 days.'],
  triage: ['Nothing to triage', 'New issues wait here until someone accepts them.'],
  labels: ['No labels yet', 'Labels sort issues across teams and projects.'],
  templates: ['No templates yet', 'A template fills in a new issue for you.'],
  documents: ['No documents yet', 'Write specs and notes next to the work.'],
  'no-results': ['No issues match these filters', 'Change the filters, or clear them.'],
  'no-team': ["You're not in a team yet", 'Ask an owner to add you.'],
  offline: ["You're offline", "This opens when you're back online."],
  'load-error': ["This couldn't be loaded", 'Try again in a moment.'],
};

const icons: Record<Props['kind'], TablerIcon> = {
  project: IconCircleDashed,
  cycle: IconCircleDashed,
  cycles: IconRefresh,
  'first-run': IconCircleDashed,
  'view-empty': IconLayoutList,
  'my-issues': IconUserCircle,
  'my-created': IconUserCircle,
  'my-subscribed': IconUserCircle,
  'my-activity': IconUserCircle,
  inbox: IconInbox,
  archive: IconArchive,
  trash: IconTrash,
  triage: IconInbox,
  labels: IconTag,
  templates: IconTemplate,
  documents: IconFileText,
  'no-results': IconFilterOff,
  'no-team': IconUsers,
  offline: IconCloudOff,
  'load-error': IconAlertTriangle,
};

/**
 * What every empty page shows: a glyph on a chip-filled tile, a short title, a line under it and the actions, centred.
 * Pages with their own words use it too, so that they look alike. Inside a section of a page (`compact`) the same words
 * are one row on a surface (the button under the words on a phone), so that a few empty sections don't push the rest of
 * the page away.
 */
export function EmptyBody({
  icon,
  sentence,
  hint,
  status,
  children,
  compact,
  className,
}: {
  icon: TablerIcon;
  /** The title. */
  sentence: ReactNode;
  /** A second, quieter line. */
  hint?: string;
  /** The title is a live region, for a page that becomes empty under the reader. */
  status?: boolean;
  /** Buttons or links. */
  children?: ReactNode;
  /** For one section of a page rather than the whole of it. */
  compact?: boolean;
  className?: string;
}) {
  if (compact) {
    return (
      <div
        className={cx(
          'grid min-h-48 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-12 gap-y-8 rounded-12 border border-transparent bg-surface-raised px-16 py-8 shadow-card',
          className,
        )}
      >
        <Icon as={icon} className="shrink-0 text-text-tertiary" />
        <p role={status ? 'status' : undefined} className="m-0 min-w-0 text-body text-text-tertiary">
          <span className="text-body-medium text-text-primary">{sentence}</span>
          {hint && (
            <>
              {/* Beside the title where there is room, under it on a phone. */}
              <span aria-hidden className="max-md:hidden">
                {' · '}
              </span>
              <span className="max-md:block">{hint}</span>
            </>
          )}
        </p>
        {/* A phone has no room beside the words: the button goes under them, in their column. */}
        {children && (
          <div className="flex gap-8 empty:hidden max-md:col-start-2 max-md:row-start-2 max-md:[&>*]:min-h-36">
            {children}
          </div>
        )}
      </div>
    );
  }
  return (
    <div
      className={cx(
        'mx-auto flex w-full flex-col items-center justify-center gap-16 px-24 py-48 text-center',
        className,
      )}
    >
      <EmptyGlyph icon={icon} />
      <div className="flex max-w-400 flex-col gap-4 text-balance">
        <p role={status ? 'status' : undefined} className="m-0 text-body-medium text-text-primary">
          {sentence}
        </p>
        {hint && <p className="m-0 text-body text-text-tertiary">{hint}</p>}
      </div>
      {children && (
        <div className="flex flex-wrap justify-center gap-8 empty:hidden max-md:[&>button]:min-h-36">{children}</div>
      )}
    </div>
  );
}

/**
 * `empty/state` (components.md, #39): a glyph, a title, a hint and at most one action, centered. A board column has
 * its own "No issues" line instead. The first run (F1 step 7) is the one exception to "one action": it offers Create
 * issue and Create project (prototypes.md, #29, point 3).
 */
export function EmptyState(props: Props) {
  // A filter that matches nothing replaces the list: said once, as it appears (WCAG 4.1.3). A live region drawn along
  // with its text is not read, so it goes through the shell's.
  const noResults = props.kind === 'no-results' ? (props.sentence ?? texts['no-results'][0]) : null;
  useEffect(() => {
    if (noResults) announce(noResults);
  }, [noResults]);
  const actions =
    props.kind === 'project' || props.kind === 'cycle' ? (
      <Button variant="primary" icon={IconPlus} shortcut="create-issue" onClick={props.onCreateIssue}>
        Create issue
      </Button>
    ) : props.kind === 'first-run' ? (
      <>
        <Button variant="primary" icon={IconPlus} shortcut="create-issue" onClick={props.onCreateIssue}>
          Create issue
        </Button>
        {props.onCreateProject && <Button onClick={props.onCreateProject}>Create project</Button>}
      </>
    ) : props.kind === 'no-results' ? (
      <Button onClick={props.onClearFilters}>Clear filters</Button>
    ) : props.kind === 'load-error' ? (
      // Not `disabled` while trying: focus stays on it.
      <Button aria-disabled={props.pending || undefined} onClick={props.onReload}>
        {props.pending ? 'Trying…' : (props.action ?? 'Reload')}
      </Button>
    ) : props.kind === 'labels' || props.kind === 'templates' || props.kind === 'documents' ? (
      props.create
    ) : null;
  return (
    // Fills the content card and centers on both axes; under the filter bar (one line or two) it fills what is left
    // of the column `ListStateBody` puts them in.
    <EmptyBody
      icon={icons[props.kind]}
      sentence={
        ((props.kind === 'load-error' || props.kind === 'no-results') && props.sentence) || texts[props.kind][0]
      }
      hint={texts[props.kind][1]}
      className={cx(props.kind === 'no-results' ? 'flex-1' : 'min-h-full', props.className)}
    >
      {actions}
    </EmptyBody>
  );
}
