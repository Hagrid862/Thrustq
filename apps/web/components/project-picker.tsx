'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { issueKey } from '../lib/issue/issue-key';
import { useIssueMutation } from '../lib/issue/use-issue-mutation';
import {
  type MoveTargets,
  personLabel,
  Query,
  selectProjectViewers,
  useIssue,
  useMoveTargets,
  useRow,
  useStore,
  useUser,
} from '../lib/store';
import { NEEDS_CONNECTION_TEXT } from '../lib/sync/connection-guard';
import { useSyncIdentity } from '../lib/sync/provider';
import { toast } from '../lib/toast';
import { ConfirmDialog } from './confirm-dialog';
import type { IssuePickerProps } from './issue-picker';
import { Picker, type PickerSection } from './picker';

type Target = { id: string; name: string; prefix: string; assigneeLoses: boolean };

/**
 * The projects as picker sections, one per team. Every team has a Triage project, so a bare name can name two rows:
 * those get the team's name. Shared with the create issue form. `online` false disables every row.
 */
export function projectSections(targets: readonly MoveTargets[], online: boolean): PickerSection[] {
  const names = new Map<string, number>();
  for (const { projects } of targets) for (const p of projects) names.set(p.name, (names.get(p.name) ?? 0) + 1);
  return targets.map(({ team, projects }) => ({
    id: team.id,
    items: projects.map((p) => ({
      value: p.id,
      label: (names.get(p.name) ?? 0) > 1 ? `${p.name} (${team.name})` : p.name,
      keywords: [p.prefix, team.name],
      disabled: !online,
    })),
  }));
}

/**
 * The project picker (F14): the projects the person can see, across teams, grouped by team, except the issue's own.
 * Picking one opens a confirmation ("WEB-42 will get a new ID in API", and "Ana will be unassigned" when the assignee
 * can't see the target, D9); confirming sends `issue.move`. The server gives the new number, so moving is
 * online-only: offline the rows are disabled with "Needs a connection".
 */
export function ProjectPicker({ issueId, trigger, open, onOpenChange }: IssuePickerProps) {
  const store = useStore();
  const issue = useIssue(issueId);
  const project = useRow('project', issue?.project_id);
  const assignee = useUser(issue?.assignee_id);
  const myId = useSyncIdentity()?.userId;
  const targets = useMoveTargets(myId, issue?.project_id ?? '');
  const { canEdit, online, mutate } = useIssueMutation();
  const [target, setTarget] = useState<Target | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const moving = useRef<string | null>(null);

  const sections = useMemo(() => projectSections(targets, online), [targets, online]);

  // The connection dropped, or sync stopped, after Confirm: the answer may take as long as the outage, and the dialog
  // ignores `Esc` while it waits, so it closes instead of trapping the person. The move goes out when back online.
  useEffect(() => {
    if (online || !target || moving.current !== issueId) return;
    setTarget(null);
    toast(canEdit ? 'The move will happen when the connection is back.' : 'Sync stopped. The move was not sent.');
  }, [online, canEdit, target, issueId]);

  if (!issue || !project) return trigger;
  const key = issueKey(project.prefix, issue);

  const pick = (value: string | null) => {
    const picked = targets.flatMap(({ projects }) => projects).find((p) => p.id === value);
    if (!picked) return;
    const sees = selectProjectViewers(new Query(store), picked.id).some((user) => user.id === issue.assignee_id);
    setTarget({
      id: picked.id,
      name: picked.name,
      prefix: picked.prefix,
      assigneeLoses: issue.assignee_id !== null && !sees,
    });
  };

  const move = async () => {
    if (!target) return;
    moving.current = issueId;
    try {
      const handle = await mutate('issue.move', { issue_id: issueId, project_id: target.id });
      const outcome = await handle?.settled;
      // A refusal is told by the engine's toast; only the success has no other voice.
      if (outcome?.status === 'applied') {
        toast(`${key} moved to ${target.prefix}-${String(outcome.result.number)}.`);
      }
    } finally {
      moving.current = null;
    }
  };

  const assigneeName = assignee ? personLabel(assignee) : 'The assignee';

  return (
    <>
      <Picker
        label="Move to project"
        placeholder="Move to project…"
        items={sections}
        value={null}
        onValueChange={pick}
        trigger={trigger}
        open={open}
        onOpenChange={(next) => {
          if (next) returnFocus.current = document.activeElement as HTMLElement | null;
          onOpenChange?.(next);
        }}
        footnote={online ? undefined : NEEDS_CONNECTION_TEXT}
        disabled={!canEdit}
      />
      <ConfirmDialog
        open={target !== null}
        onOpenChange={(next) => {
          if (!next) setTarget(null);
        }}
        title={`Move ${key} to ${target?.name ?? ''}?`}
        confirmLabel="Move issue"
        onConfirm={move}
        unavailable={online ? undefined : NEEDS_CONNECTION_TEXT}
        returnFocus={returnFocus}
      >
        {`${key} will get a new ID in ${target?.name ?? ''}. Links to ${key} will keep working.`}
        {target?.assigneeLoses ? ` ${assigneeName} will be unassigned.` : ''}
      </ConfirmDialog>
    </>
  );
}
