import type { SyncRow } from '@thrustq/shared';

/** A label an issue can take, with the name a list shows: "Group / Name" for a label of a group. */
export type ApplicableLabel = { label: SyncRow<'label'>; name: string };

/** Every label but the groups, by the shown name, so the labels of one group sit together. */
export function applicableLabels(labels: readonly SyncRow<'label'>[]): ApplicableLabel[] {
  const groups = new Map(labels.filter((label) => label.is_group).map((label) => [label.id, label.name]));
  return labels
    .filter((label) => !label.is_group)
    .map((label) => {
      const group = label.parent_id ? groups.get(label.parent_id) : undefined;
      return { label, name: group ? `${group} / ${label.name}` : label.name };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The label IDs after `added` is put on: an issue has one label of a group, so the others of its group come off. */
export function withLabel(labels: readonly SyncRow<'label'>[], current: readonly string[], added: string): string[] {
  const group = labels.find((label) => label.id === added)?.parent_id;
  const others = group ? new Set(labels.filter((label) => label.parent_id === group).map((label) => label.id)) : null;
  return [...current.filter((id) => id !== added && !others?.has(id)), added];
}

/** A multi-select's new value with the group rule applied to what was just picked. */
export function pickedLabels(
  labels: readonly SyncRow<'label'>[],
  previous: readonly string[],
  next: readonly string[],
): string[] {
  return next.filter((id) => !previous.includes(id)).reduce((ids, id) => withLabel(labels, ids, id), [...next]);
}
