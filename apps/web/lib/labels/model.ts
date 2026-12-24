import type { SyncRow } from '@thrustq/shared';
import { type Query, selectLabels } from '../store';

/** The labels page: the groups with their labels, then the labels in no group, each with the issues that have it. */
export type LabelList = {
  groups: { group: SyncRow<'label'>; labels: SyncRow<'label'>[] }[];
  ungrouped: SyncRow<'label'>[];
  /** Label ID to the number of issues, of those this device holds. */
  counts: ReadonlyMap<string, number>;
};

export function selectLabelList(query: Query): LabelList {
  const labels = selectLabels(query);
  const groups = labels.filter((label) => label.is_group).map((group) => ({ group, labels: [] as SyncRow<'label'>[] }));
  const byId = new Map(groups.map((entry) => [entry.group.id, entry]));
  const ungrouped: SyncRow<'label'>[] = [];
  for (const label of labels) {
    if (label.is_group) continue;
    const group = label.parent_id ? byId.get(label.parent_id) : undefined;
    (group ? group.labels : ungrouped).push(label);
  }
  const counts = new Map<string, number>();
  for (const link of query.rows('issue_label')) counts.set(link.label_id, (counts.get(link.label_id) ?? 0) + 1);
  return { groups, ungrouped, counts };
}
