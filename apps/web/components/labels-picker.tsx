'use client';

import { labelColorSchema, nameSchema, type SyncRow } from '@thrustq/shared';
import { useMemo } from 'react';
import { labelsChangeText } from '../lib/issue/change-announcement';
import { applicableLabels, pickedLabels } from '../lib/issue/label-groups';
import { useIssueEditing } from '../lib/issue/use-archived';
import { uuid7 } from '../lib/local-db/uuid7';
import { useIssue, useIssueLabels, useLabels, useWorkspaceRole } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { useNeedsConnectionText } from '../lib/sync/use-needs-connection-text';
import { toast } from '../lib/toast';
import type { IssuePickerProps } from './issue-picker';
import { LabelDot } from './label-chip';
import { Picker, type PickerItem } from './picker';

/** The color of a new label: the colors in turn, so a workspace's first labels differ (the picker has no color step). */
export function nextLabelColor(existing: number) {
  const colors = labelColorSchema.options;
  return colors[existing % colors.length] ?? 'blue';
}

/**
 * The workspace's labels as picker rows, shared with the create issue form. A group is not a label an issue takes, so it
 * has no row; its labels read "Group / Name" and sit together.
 */
export function labelItems(labels: readonly SyncRow<'label'>[]): PickerItem[] {
  return applicableLabels(labels).map(({ label, name }) => ({
    value: label.id,
    label: name,
    leading: <LabelDot color={label.color} />,
  }));
}

/**
 * The labels picker (F8, `L`): every label of the workspace, multi-select. `Enter` toggles the highlighted one and the
 * picker stays open. Adding and removing go out one label at a time (`issue.add_label`, `issue.remove_label`, work
 * offline), never as a replaced set. Typing a name no label matches offers "Create label": `label.create` needs a
 * connection, so offline the row is disabled with "Needs a connection". The new label is put on the issue once the
 * server has made it. A guest can't make labels (#715), so no such row for them.
 */
export function LabelsPicker({ issueId, trigger, open, onOpenChange, returnFocusTo }: IssuePickerProps) {
  const needsConnection = useNeedsConnectionText();
  const issue = useIssue(issueId);
  const labels = useLabels();
  const applied = useIssueLabels(issueId);
  const { canEdit, online, mutate } = useIssueEditing(issueId);
  const guest = useWorkspaceRole(useSyncIdentity()?.userId) === 'guest';

  const items = useMemo(() => labelItems(labels), [labels]);
  const value = useMemo(() => applied.map((label) => label.id), [applied]);
  if (!issue) return trigger;

  const change = (next: string[]) => {
    // One line for the whole change, said with the first mutation: the labels the issue has now.
    let said = false;
    const announcement = () => {
      if (said) return undefined;
      said = true;
      const kept = pickedLabels(labels, value, next);
      return labelsChangeText(labels.filter((label) => kept.includes(label.id)).map((label) => label.name));
    };
    for (const id of next)
      if (!value.includes(id)) void mutate('issue.add_label', { issue_id: issueId, label_id: id }, announcement());
    for (const id of value)
      if (!next.includes(id)) void mutate('issue.remove_label', { issue_id: issueId, label_id: id }, announcement());
  };

  const create = async (name: string) => {
    const valid = nameSchema.safeParse(name);
    if (!valid.success) {
      toast('Use 80 characters or fewer.');
      return;
    }
    const id = uuid7();
    const handle = await mutate('label.create', { id, name: valid.data, color: nextLabelColor(labels.length) });
    if (!handle) return;
    const outcome = await handle.settled;
    if (outcome.status === 'applied') {
      const names = [...applied.map((label) => label.name), valid.data];
      void mutate('issue.add_label', { issue_id: issueId, label_id: id }, labelsChangeText(names));
    } else if (outcome.status === 'rejected' && outcome.code === 'label_name_taken') {
      toast(`A label named “${valid.data}” already exists.`);
    }
  };

  return (
    <Picker
      multiple
      label="Add labels"
      placeholder="Add labels…"
      items={items}
      value={value}
      onValueChange={change}
      create={
        guest
          ? undefined
          : {
              label: (query) => `Create label “${query}”`,
              onCreate: (query) => void create(query),
              unavailable: online ? undefined : needsConnection,
            }
      }
      trigger={trigger}
      open={open}
      onOpenChange={onOpenChange}
      returnFocusTo={returnFocusTo}
      disabled={!canEdit}
    />
  );
}
