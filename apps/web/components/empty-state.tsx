import {
  IconArchive,
  IconArrowsSplit,
  IconBell,
  IconCloudOff,
  IconCopyCheck,
  IconFile,
  IconFilter2,
  IconFilterOff,
  IconMoodCheck,
  IconPlugConnectedX,
  IconRefresh,
  IconSearch,
  IconStack2,
  IconTag,
  IconTemplate,
  IconTrash,
  IconUsersGroup,
  type Icon as TablerIcon,
} from '@tabler/icons-react';
import Link from 'next/link';
import { type ReactNode, useEffect } from 'react';
import { announce } from '../lib/announce';
import { contentId } from '../lib/content-id';
import { cx } from '../lib/cx';
import { Button, buttonClass } from './button';
import { Icon } from './icon';

/** Each kind, with the handler of its one action where it has one. */
type Props = { className?: string } & (
  | { kind: 'project'; onCreateIssue: () => void }
  /** `onAddIssues` picks issues there already are; left out where the cycle takes none. */
  | { kind: 'cycle'; onCreateIssue: () => void; onAddIssues?: () => void }
  /**
   * The Triage project right after the workspace was created. Create project (#181) shows only with a handler: it is
   * for owners, so whoever can't create a project never sees the button. Create issue comes with #105.
   */
  | { kind: 'first-run'; onCreateIssue?: () => void; onCreateProject?: () => void }
  /** `sentence` for a page that lists something other than issues. */
  | { kind: 'no-results'; onClearFilters: () => void; sentence?: string }
  /** The search page before anything is typed, and when nothing was found for what was. */
  | { kind: 'search'; onFilter: () => void }
  | { kind: 'not-found'; words: string }
  /** A page whose data isn't on this device and can't be fetched now (#189): offline, or sync failed. */
  | { kind: 'offline' }
  /**
   * `onReload` reloads the page, or does what `action` names instead. `sentence` says more than the default one;
   * `pending` while the action is being tried.
   */
  | { kind: 'load-error'; onReload: () => void; action?: string; sentence?: string; pending?: boolean }
  /** A saved view with no issue in it: its project was lost, or nothing matches yet (F19). No action. */
  | { kind: 'view-empty' }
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
        | 'trash'
        | 'labels'
        | 'templates'
        | 'documents'
        | 'projects';
      /** Where to go from here, for a page that can't be filled from itself. */
      link?: { label: string; href: string };
    }
);

type Content = {
  icon: TablerIcon;
  /** What there is to say, in a sentence. */
  title: string;
  /** What will be here, and what brings it. Left out where the sentence says it all. */
  text?: string;
};

const contents: Record<Props['kind'], Content> = {
  project: { icon: IconCopyCheck, title: 'No issues yet.', text: 'Write down the first thing to be done here.' },
  cycle: {
    icon: IconRefresh,
    title: 'No issues in this cycle yet.',
    text: 'Create one here, or add issues you already have.',
  },
  cycles: { icon: IconRefresh, title: 'This team has no cycles.', text: 'An owner can turn them on in team settings.' },
  'first-run': { icon: IconCopyCheck, title: 'No issues yet.', text: 'Write down the first thing to be done.' },
  'view-empty': {
    icon: IconFilter2,
    title: 'No issues in this view.',
    text: 'Issues that match the view show here by themselves.',
  },
  'my-issues': { icon: IconMoodCheck, title: 'Nothing assigned to you.', text: 'Issues given to you show here.' },
  'my-created': { icon: IconCopyCheck, title: 'You haven’t created an issue yet.' },
  'my-subscribed': {
    icon: IconBell,
    title: 'You aren’t subscribed to any issue.',
    text: 'Subscribe to one to hear of its changes in your Inbox.',
  },
  'my-activity': { icon: IconCopyCheck, title: 'Issues you change or comment on show here.' },
  inbox: {
    icon: IconMoodCheck,
    title: "You're all caught up.",
    text: 'Mentions, comments and issues assigned to you arrive here.',
  },
  archive: {
    icon: IconArchive,
    title: 'Nothing is archived.',
    text: 'Archive an issue to take it out of the lists without losing it. Search still finds it, and you can bring it back from here.',
  },
  trash: {
    icon: IconTrash,
    title: 'The trash is empty.',
    text: 'A deleted issue stays here for 30 days. Until then you can restore it.',
  },
  triage: {
    icon: IconArrowsSplit,
    title: 'Nothing to triage.',
    text: 'New issues wait here until the team accepts them.',
  },
  labels: { icon: IconTag, title: 'No labels yet.', text: 'Labels sort issues by what they are about.' },
  templates: {
    icon: IconTemplate,
    title: 'No templates yet.',
    text: 'A template fills in a new issue, so the same things are never forgotten.',
  },
  documents: {
    icon: IconFile,
    title: 'No documents yet.',
    text: 'Plans, notes and decisions, kept beside the work they are about.',
  },
  projects: { icon: IconStack2, title: 'No projects yet.', text: 'A project holds the issues of one piece of work.' },
  search: {
    icon: IconSearch,
    title: 'Find anything in the workspace.',
    text: 'Search issues and projects by title, ID, description or comment, or filter the issues.',
  },
  'not-found': {
    icon: IconSearch,
    title: 'Nothing found.',
    text: 'Try fewer or other words, or an ID such as WEB-42.',
  },
  'no-results': { icon: IconFilterOff, title: 'No issues match these filters.' },
  'no-team': { icon: IconUsersGroup, title: "You're not in a team yet.", text: 'Ask an owner or admin to add you.' },
  offline: { icon: IconCloudOff, title: "You're offline.", text: "This opens when you're back online." },
  'load-error': { icon: IconPlugConnectedX, title: "This couldn't be loaded." },
};

function titleOf(props: Props): string {
  if (props.kind === 'not-found') return `Nothing found for “${props.words}”.`;
  return ((props.kind === 'load-error' || props.kind === 'no-results') && props.sentence) || contents[props.kind].title;
}

/**
 * What stands in for a list with nothing in it, centered: an icon, what there is to say, what will be here, and at most
 * one action (lurt.md, "Empty states"). A board column has its own "No issues" line instead. The first run (F1 step 7)
 * is the one exception to "one action": it hints at Create issue and Create project (prototypes.md, #29, point 3).
 */
export function EmptyState(props: Props) {
  const { icon, text } = contents[props.kind];
  const title = titleOf(props);
  // A filter that matches nothing replaces the list: said once, as it appears (WCAG 4.1.3). A live region drawn along
  // with its text is not read, so it goes through the shell's.
  const noResults = props.kind === 'no-results' ? title : null;
  useEffect(() => {
    if (noResults) announce(noResults);
  }, [noResults]);
  return (
    <div
      className={cx(
        // Fills the content card and centers on both axes; under the filter bar (one line or two) it fills what is left
        // of the column `ListStateBody` puts them in.
        'mx-auto flex w-full flex-col items-center justify-center gap-4 px-6 py-12 text-center',
        // It takes the place of a list, or of its placeholder: it fades in there.
        'transition-opacity duration-(--lurt-duration-base) starting:opacity-0',
        props.kind === 'no-results' ? 'flex-1' : 'min-h-full',
        props.className,
      )}
    >
      <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-surface-group-header text-text-secondary forced-colors:border">
        <Icon as={icon} size={20} />
      </span>
      <div className="flex max-w-100 flex-col gap-1">
        <p className="m-0 wrap-anywhere text-body-lg-semibold text-text-primary">{title}</p>
        {text && <p className="m-0 text-pretty text-body text-text-secondary">{text}</p>}
      </div>
      <Action {...props} />
    </div>
  );
}

function Action(props: Props): ReactNode {
  switch (props.kind) {
    case 'project':
      return (
        <Button shortcut="create-issue" onClick={props.onCreateIssue}>
          Create issue
        </Button>
      );
    case 'cycle':
      return (
        <div className="flex flex-wrap justify-center gap-2">
          <Button shortcut="create-issue" onClick={props.onCreateIssue}>
            Create issue
          </Button>
          {props.onAddIssues && (
            <Button aria-haspopup="dialog" onClick={props.onAddIssues}>
              Add issues
            </Button>
          )}
        </div>
      );
    case 'first-run':
      return (
        <div className="flex flex-wrap justify-center gap-2">
          <Button shortcut="create-issue" onClick={props.onCreateIssue}>
            Create issue
          </Button>
          {props.onCreateProject && <Button onClick={props.onCreateProject}>Create project</Button>}
        </div>
      );
    case 'no-results':
      return (
        <Button
          onClick={() => {
            // The button goes with the filters: focus moves to the page, not to nowhere.
            document.getElementById(contentId)?.focus();
            props.onClearFilters();
          }}
        >
          Clear filters
        </Button>
      );
    case 'search':
      return <Button onClick={props.onFilter}>Filter issues</Button>;
    case 'load-error':
      return (
        // Not `disabled` while trying: focus stays on it.
        <Button aria-disabled={props.pending || undefined} onClick={props.onReload}>
          {props.pending ? 'Trying…' : (props.action ?? 'Reload')}
        </Button>
      );
    default:
      return 'link' in props && props.link ? (
        <Link href={props.link.href} className={buttonClass('secondary', 'default')}>
          {props.link.label}
        </Link>
      ) : null;
  }
}
