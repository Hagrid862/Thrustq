import type { SyncRow } from '@thrustq/shared';
import { Markdown } from './markdown';

type Props = { issue: Pick<SyncRow<'issue'>, 'description'> };

/**
 * The description, read-only here (components.md, `issue/description`): the Markdown body in `type/reading`, or the
 * placeholder "Add a description…" when it is empty. Editing and the autosave (`issue.set_description` with its base
 * version, the conflict draft) are #107, which swaps the body for the Markdown editor.
 *
 * A region with its own heading, so the headings inside the Markdown start at `h3`.
 */
export function IssueDescription({ issue }: Props) {
  return (
    <section aria-labelledby="issue-description-heading">
      <h2 id="issue-description-heading" className="sr-only">
        Description
      </h2>
      {issue.description.trim() === '' ? (
        <p className="text-reading text-text-tertiary">Add a description…</p>
      ) : (
        <Markdown headingLevel={3} className="text-reading text-text-primary">
          {issue.description}
        </Markdown>
      )}
    </section>
  );
}
