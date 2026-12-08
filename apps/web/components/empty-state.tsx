import { cx } from '../lib/cx';
import { Button } from './button';

/** Each Figma `empty/state` `Kind`, with the handler of its one action where it has one. */
type Props = { className?: string } & (
  | { kind: 'project'; onCreateIssue: () => void }
  | { kind: 'no-results'; onClearFilters: () => void }
  | { kind: 'my-issues' | 'no-team' }
);

const sentences: Record<Props['kind'], string> = {
  project: 'No issues yet.',
  'my-issues': 'Nothing assigned to you.',
  'no-results': 'No issues match these filters.',
  'no-team': "You're not in a team yet. Ask an owner to add you.",
};

/**
 * `empty/state` (components.md, #39): one sentence and at most one secondary action, centered. No icon,
 * no illustration. A board column has its own "No issues" line instead.
 */
export function EmptyState(props: Props) {
  return (
    <div className={cx('mx-auto flex w-360 max-w-full flex-col items-center gap-16 p-48 text-center', props.className)}>
      <p className="text-reading text-text-secondary">{sentences[props.kind]}</p>
      {props.kind === 'project' && (
        <Button shortcut="create-issue" onClick={props.onCreateIssue}>
          Create issue
        </Button>
      )}
      {props.kind === 'no-results' && <Button onClick={props.onClearFilters}>Clear filters</Button>}
    </div>
  );
}
