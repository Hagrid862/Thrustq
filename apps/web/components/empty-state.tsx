import { useEffect } from 'react';
import { announce } from '../lib/announce';
import { contentId } from '../lib/content-id';
import { cx } from '../lib/cx';
import { Button } from './button';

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
        | 'trash'
        | 'labels'
        | 'templates'
        | 'documents';
    }
);

const sentences: Record<Props['kind'], string> = {
  project: 'No issues yet.',
  cycle: 'No issues in this cycle yet.',
  cycles: 'This team has no cycles. An owner can turn them on in team settings.',
  'first-run': 'No issues yet.',
  'view-empty': 'No issues in this view.',
  'my-issues': 'Nothing assigned to you.',
  'my-created': 'You haven’t created an issue yet.',
  'my-subscribed': 'You aren’t subscribed to any issue.',
  'my-activity': 'Issues you change or comment on show here.',
  inbox: "You're all caught up.",
  archive: 'Nothing is archived.',
  trash: 'The trash is empty.',
  triage: 'Nothing to triage.',
  labels: 'No labels yet.',
  templates: 'No templates yet.',
  documents: 'No documents yet.',
  'no-results': 'No issues match these filters.',
  'no-team': "You're not in a team yet. Ask an owner to add you.",
  offline: "You're offline. This opens when you're back online.",
  'load-error': "This couldn't be loaded.",
};

/**
 * `empty/state` (components.md, #39): one sentence and at most one secondary action, centered. No icon,
 * no illustration. A board column has its own "No issues" line instead. The first run (F1 step 7) is the one
 * exception to "one action": it hints at Create issue and Create project (prototypes.md, #29, point 3).
 */
export function EmptyState(props: Props) {
  // A filter that matches nothing replaces the list: said once, as it appears (WCAG 4.1.3). A live region drawn along
  // with its text is not read, so it goes through the shell's.
  const noResults = props.kind === 'no-results' ? (props.sentence ?? sentences['no-results']) : null;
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
      <p className="text-reading text-text-secondary">
        {((props.kind === 'load-error' || props.kind === 'no-results') && props.sentence) || sentences[props.kind]}
      </p>
      {(props.kind === 'project' || props.kind === 'cycle') && (
        <Button shortcut="create-issue" onClick={props.onCreateIssue}>
          Create issue
        </Button>
      )}
      {props.kind === 'first-run' && (
        <div className="flex flex-wrap justify-center gap-2">
          <Button shortcut="create-issue" onClick={props.onCreateIssue}>
            Create issue
          </Button>
          {props.onCreateProject && <Button onClick={props.onCreateProject}>Create project</Button>}
        </div>
      )}
      {props.kind === 'no-results' && (
        <Button
          onClick={() => {
            // The button goes with the filters: focus moves to the page, not to nowhere.
            document.getElementById(contentId)?.focus();
            props.onClearFilters();
          }}
        >
          Clear filters
        </Button>
      )}
      {props.kind === 'load-error' && (
        // Not `disabled` while trying: focus stays on it.
        <Button aria-disabled={props.pending || undefined} onClick={props.onReload}>
          {props.pending ? 'Trying…' : (props.action ?? 'Reload')}
        </Button>
      )}
    </div>
  );
}
