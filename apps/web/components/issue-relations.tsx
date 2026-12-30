'use client';

import { Presence } from '@lurtia/lurt';
import { IconX } from '@tabler/icons-react';
import { hasIssueNumber, type SyncRow } from '@thrustq/shared';
import Link from 'next/link';
import { useId, useMemo, useRef } from 'react';
import { cx } from '../lib/cx';
import { issueKey } from '../lib/issue/issue-key';
import { relationGroups, relationRemovedText, relationSideWords } from '../lib/issue/relations';
import { useIssueMutation } from '../lib/issue/use-issue-mutation';
import { routes } from '../lib/routes';
import { type IssueRelationEntry, useIssueRelations, useRow } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { useEverPresent } from '../lib/use-ever-present';
import { Appear } from './appear';
import { CountPill } from './count-pill';
import { FoldList } from './fold-list';
import { IconButton } from './icon-button';
import { BlockHeader, blockRowClass } from './issue-block';
import { IssueStatusIcon } from './issue-status-icon';

type Props = {
  issue: Pick<SyncRow<'issue'>, 'id' | 'project_id'>;
  /** The workspace slug of the address the rows link to. */
  workspace: string;
};

/**
 * The Relations block of the issue view (P15, F9): under the sub-issues, a group for each way this issue is related to
 * others (Blocked by, Blocks, Related, Duplicate of, and Duplicated by for the other end of a duplicate), and in it a
 * row per issue: status, ID and title as one link, and a button that removes the relation. A relation is stored once and
 * each issue reads it from its own side, so removing it from either issue is the same `issue_relation.remove` with the
 * row's own columns.
 *
 * Only relations to issues the person can see are listed (`selectIssueRelations`), so the block says nothing of one
 * they can't. It shows only while there is a relation; adding one is `⌘K` or the issue menu ("Mark as blocked by…" and
 * the others). Removing needs a connection state that can change things and projects that aren't archived (the server
 * refuses a change in an archived project). Removing moves focus to the next remove button, or to the issue menu when
 * it was the last one, so keyboard focus isn't lost when the row goes.
 */
export function IssueRelations({ issue, workspace }: Props) {
  const userId = useSyncIdentity()?.userId;
  const entries = useIssueRelations(issue.id, userId);
  const project = useRow('project', issue.project_id);
  const { canEdit, mutate } = useIssueMutation();
  const headingId = useId();
  const section = useRef<HTMLElement>(null);
  const groups = useMemo(
    () =>
      relationGroups.flatMap(({ side, title }) => {
        const group = entries.filter((entry) => entry.side === side);
        return group.length === 0 ? [] : [{ side, title, entries: group }];
      }),
    [entries],
  );
  const drawn = useEverPresent(groups, (group) => group.side);
  const projectOpen = project !== undefined && project.archived_at === null;

  const remove = (entry: IssueRelationEntry, key: string) => {
    // Focus moves first, while the row is still there: the next remove button, else the previous, else the issue menu.
    // A row that is folding away (`inert`) is not one to go to.
    const buttons = [...(section.current?.querySelectorAll<HTMLElement>('button[data-remove-relation]') ?? [])].filter(
      (button) => !button.closest('[inert]'),
    );
    const index = buttons.findIndex((button) => button.dataset.removeRelation === entry.relation.id);
    const next =
      buttons[index + 1] ?? buttons[index - 1] ?? document.querySelector<HTMLElement>('button[data-issue-menu]');
    next?.focus();
    const { issue_id, related_issue_id, type } = entry.relation;
    void mutate('issue_relation.remove', { issue_id, related_issue_id, type }, relationRemovedText(entry.side, key));
  };

  return (
    <Appear>
      {entries.length > 0 && (
        <div className="motion-fold motion-fold-bleed">
          {/* The space above is outside the region, so it folds with it and is not part of it. */}
          <div className="pt-4">
            <section ref={section} aria-labelledby={headingId} className="flex flex-col">
              <BlockHeader id={headingId} title="Relations" count={<CountPill>{entries.length}</CountPill>} />
              {drawn.map(({ key, item: group, present, added }) => (
                <Presence key={key} present={present} appear={added}>
                  <div className="motion-fold">
                    <div>
                      <h3 className="px-2 pt-1.5 pb-0.5 text-small text-text-tertiary">{group.title}</h3>
                      <FoldList items={group.entries} keyOf={(entry) => entry.relation.id}>
                        {(entry) => (
                          <div className="pt-0.5">
                            <RelationRow
                              entry={entry}
                              workspace={workspace}
                              removable={canEdit && projectOpen && entry.project.archived_at === null}
                              onRemove={remove}
                            />
                          </div>
                        )}
                      </FoldList>
                    </div>
                  </div>
                </Presence>
              ))}
            </section>
          </div>
        </div>
      )}
    </Appear>
  );
}

/**
 * One related issue: 32 px like a sub-issue row (the status icon, the ID and the title as one link, to the UUID until
 * the server has numbered the issue), and the remove button at the end, in the tab order.
 */
function RelationRow({
  entry,
  workspace,
  removable,
  onRemove,
}: {
  entry: IssueRelationEntry;
  workspace: string;
  removable: boolean;
  onRemove: (entry: IssueRelationEntry, key: string) => void;
}) {
  const { issue, project, side } = entry;
  const key = issueKey(project.prefix, issue);
  return (
    <div className="flex items-center gap-1 rounded-lg motion-state focus-within:bg-surface-hover hover:bg-surface-hover">
      <Link
        href={routes.issue(workspace, hasIssueNumber(issue) ? key : issue.id)}
        className={cx(
          blockRowClass,
          'min-w-0 flex-1',
          'outline-none -outline-offset-2 focus-visible:outline-2 focus-visible:outline-accent-focus',
        )}
      >
        <IssueStatusIcon issue={issue} />
        <span className="min-w-col-id shrink-0 whitespace-nowrap text-small text-text-tertiary tabular-nums">
          {key}
        </span>
        <span className="min-w-0 flex-1 truncate text-text-primary">{issue.title}</span>
      </Link>
      {removable && (
        <IconButton
          icon={IconX}
          size="small"
          label={`Remove relation: ${relationSideWords[side]} ${key}`}
          data-remove-relation={entry.relation.id}
          className="mr-1 shrink-0"
          onClick={() => onRemove(entry, key)}
        />
      )}
    </div>
  );
}
