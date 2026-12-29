'use client';

/**
 * The parent and the relations of the create issue form (#702): chips that open a search of the local copy. What they
 * hold goes into the draft; the dialog sends it once the issue exists.
 */
import { IconX } from '@tabler/icons-react';
import type { SyncRow } from '@thrustq/shared';
import { useCallback, useMemo, useRef, useState } from 'react';
import type { DraftRelation } from '../lib/issue/create-issue';
import { issueKey } from '../lib/issue/issue-key';
import { type RelationAction, relationActions } from '../lib/issue/relations';
import { ISSUE_JUMP_LIMIT, searchIssues } from '../lib/issue/search';
import { canSeeProject, Query, selectWorkspaceRole, useQuery, useStore } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { Appear } from './appear';
import { Button } from './button';
import { Icon } from './icon';
import { parentIcons } from './issue-parent-commands';
import { relationIcons } from './issue-relation-commands';
import { IssueStatusIcon } from './issue-status-icon';
import { Picker, type PickerItem } from './picker';

const NO_PARENT = 'none';

type Accept = (issue: SyncRow<'issue'>) => boolean;

const issueItem = (issue: SyncRow<'issue'>, key: string): PickerItem => ({
  value: issue.id,
  label: `${key} ${issue.title}`,
  keywords: [key, issue.title],
  leading: <IssueStatusIcon issue={issue} />,
});

/**
 * The rows of an issue picker: with nothing typed the issues changed last, else what the search of `⌘K` finds. Both
 * hold only issues the person can see, of projects that aren't archived.
 */
function useIssuePicker(accept: Accept, open: boolean) {
  const store = useStore();
  const userId = useSyncIdentity()?.userId;
  const recentIds = useQuery(`recent-issues:${userId}:${open}`, (query) => {
    if (!open || !userId) return [];
    const role = selectWorkspaceRole(query, userId);
    if (role === null) return [];
    const found: SyncRow<'issue'>[] = [];
    for (const issue of query.rows('issue')) {
      const project = query.row('project', issue.project_id);
      // An archived issue is in no list (#697): only a typed search finds it, as `⌘K` does.
      if (issue.archived_at) continue;
      if (project && project.archived_at === null && canSeeProject(query, project, userId, role)) found.push(issue);
    }
    return found.sort((a, b) => b.updated_at.localeCompare(a.updated_at)).map((issue) => issue.id);
  });

  const recent = useMemo(() => {
    const query = new Query(store);
    const rows: PickerItem[] = [];
    for (const issueId of recentIds) {
      const issue = query.row('issue', issueId);
      const project = issue && query.row('project', issue.project_id);
      if (issue && project && accept(issue)) rows.push(issueItem(issue, issueKey(project.prefix, issue)));
      if (rows.length === ISSUE_JUMP_LIMIT) break;
    }
    return rows;
  }, [recentIds, store, accept]);

  const search = useCallback(
    (text: string): PickerItem[] =>
      userId
        ? searchIssues(new Query(store), userId, text, { limit: Number.MAX_SAFE_INTEGER })
            .filter((hit) => hit.project.archived_at === null && accept(hit.issue))
            .slice(0, ISSUE_JUMP_LIMIT)
            .map((hit) => issueItem(hit.issue, hit.key))
        : [],
    [store, userId, accept],
  );

  return { recent, search };
}

/** The ID and title of one issue of the copy, or `null`. */
function useIssueName(issueId: string | null): { key: string; title: string } | null {
  const name = useQuery(`issue-name:${issueId}`, (query) => {
    const issue = issueId ? query.row('issue', issueId) : undefined;
    const project = issue && query.row('project', issue.project_id);
    return issue && project ? [issueKey(project.prefix, issue), issue.title] : [];
  });
  const [key, title] = name;
  return key === undefined || title === undefined ? null : { key, title };
}

type ParentProps = {
  projectId: string;
  value: string | null;
  onChange: (parentId: string | null) => void;
};

/** "Parent": a top-level issue of the project the new issue goes to (one level of sub-issues). */
export function ParentChip({ projectId, value, onChange }: ParentProps) {
  const [open, setOpen] = useState(false);
  const accept = useCallback<Accept>(
    (issue) => issue.project_id === projectId && issue.parent_id === null,
    [projectId],
  );
  const { recent, search } = useIssuePicker(accept, open);
  const chosen = useIssueName(value);
  const none: PickerItem = {
    value: NO_PARENT,
    label: 'No parent',
    leading: <Icon as={parentIcons.removeParent} />,
  };
  return (
    <Picker
      label="Set parent"
      placeholder="Find the parent issue…"
      items={value === null ? recent : [none, ...recent]}
      search={search}
      value={value}
      onValueChange={(picked) => {
        if (picked !== null) onChange(picked === NO_PARENT ? null : picked);
      }}
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button
          size="small"
          icon={parentIcons.setParent}
          aria-label={`Parent: ${chosen ? `${chosen.key} ${chosen.title}` : 'none'}`}
        >
          {chosen ? `Parent ${chosen.key}` : 'Parent'}
        </Button>
      }
    />
  );
}

const chipKey = (relation: DraftRelation) => `${relation.action}:${relation.issueId}`;

/** A chip that comes and goes: it opens its width in the row, and takes the row's gap with it. */
export const chipSlot = 'motion-item [--collapse-gap:--spacing(2)]';

const relationName: Record<RelationAction, string> = {
  blocked_by: 'Blocked by',
  blocking: 'Blocking',
  related: 'Related to',
  duplicate_of: 'Duplicate of',
};

const relationItems: PickerItem[] = relationActions.map(({ action, title }) => ({
  value: action,
  label: title,
  leading: <Icon as={relationIcons[action]} />,
}));

type RelationsProps = {
  value: readonly DraftRelation[];
  onChange: (relations: DraftRelation[]) => void;
};

/**
 * "Relation": first what kind, then which issue. The second picker is there only while the first one's choice waits for
 * its issue. Each relation is a chip that takes it off again.
 */
export function RelationChips({ value, onChange }: RelationsProps) {
  const [kind, setKind] = useState<RelationAction | null>(null);
  // Which choice this is: the search of an earlier one, still on its way out, is not taken over.
  const [round, setRound] = useState(0);
  const kindTrigger = useRef<HTMLButtonElement>(null);
  // A chip that was taken off stays in this list, so that it can fold away.
  const [seen, setSeen] = useState(value);
  const added = value.filter((relation) => !seen.some((other) => chipKey(other) === chipKey(relation)));
  if (added.length > 0) setSeen([...seen, ...added]);
  return (
    <>
      {seen.map((old) => {
        const relation = value.find((other) => chipKey(other) === chipKey(old));
        return (
          <Appear key={chipKey(old)}>
            {relation && (
              <div className={chipSlot}>
                <RelationChip
                  relation={relation}
                  onRemove={() => {
                    onChange(value.filter((other) => other !== relation));
                    kindTrigger.current?.focus();
                  }}
                />
              </div>
            )}
          </Appear>
        );
      })}
      <Picker
        label="Add relation"
        placeholder="Add relation…"
        items={relationItems}
        value={null}
        onValueChange={(picked) => {
          setKind(relationActions.find((entry) => entry.action === picked)?.action ?? null);
          setRound(round + 1);
        }}
        trigger={
          <Button ref={kindTrigger} size="small" icon={relationIcons.related}>
            Relation
          </Button>
        }
      />
      <Appear>
        {kind !== null && (
          <div key={round} className={chipSlot}>
            <RelatedIssuePicker
              kind={kind}
              relations={value}
              onPick={(issueId) => onChange([...value, { action: kind, issueId }])}
              onClose={() => setKind(null)}
              returnFocusTo={() => kindTrigger.current}
            />
          </div>
        )}
      </Appear>
    </>
  );
}

function RelatedIssuePicker({
  kind,
  relations,
  onPick,
  onClose,
  returnFocusTo,
}: {
  kind: RelationAction;
  relations: readonly DraftRelation[];
  onPick: (issueId: string) => void;
  onClose: () => void;
  returnFocusTo: () => HTMLElement | null;
}) {
  // One relation per issue: a second one of another kind would say two things about the same pair.
  const accept = useCallback<Accept>((issue) => !relations.some((entry) => entry.issueId === issue.id), [relations]);
  const { recent, search } = useIssuePicker(accept, true);
  // Closed here first, so the list leaves with its motion while the chip folds away.
  const [open, setOpen] = useState(true);
  return (
    <Picker
      label={relationName[kind]}
      placeholder="Find the issue…"
      items={recent}
      search={search}
      value={null}
      onValueChange={(picked) => {
        if (picked !== null) onPick(picked);
      }}
      open={open}
      onOpenChange={(next) => {
        if (next) return;
        setOpen(false);
        onClose();
      }}
      returnFocusTo={returnFocusTo}
      trigger={<Button size="small">{`${relationName[kind]}…`}</Button>}
    />
  );
}

function RelationChip({ relation, onRemove }: { relation: DraftRelation; onRemove: () => void }) {
  const issue = useIssueName(relation.issueId);
  // The issue left the copy: nothing is related to it, and nothing is sent.
  if (!issue) return null;
  const text = `${relationName[relation.action]} ${issue.key}`;
  return (
    <Button
      size="small"
      icon={relationIcons[relation.action]}
      aria-label={`${text}, remove relation`}
      onClick={onRemove}
    >
      {text}
      <Icon as={IconX} size={14} className="ml-1 text-text-tertiary" />
    </Button>
  );
}
