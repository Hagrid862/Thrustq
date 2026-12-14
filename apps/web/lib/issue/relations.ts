import type { IssueRelationSide, MutationArgs } from '@thrustq/shared';

/** The groups of the Relations block, in the order they show (P15). `duplicated_by` is the other side of "Duplicate of". */
export const relationGroups: readonly { side: IssueRelationSide; title: string }[] = [
  { side: 'blocked_by', title: 'Blocked by' },
  { side: 'blocks', title: 'Blocks' },
  { side: 'related', title: 'Related' },
  { side: 'duplicate_of', title: 'Duplicate of' },
  { side: 'duplicated_by', title: 'Duplicated by' },
];

/** The words of one side, lower case, for a sentence: a button's name, a screen reader's announcement. */
export const relationSideWords: Record<IssueRelationSide, string> = {
  blocked_by: 'blocked by',
  blocks: 'blocks',
  related: 'related to',
  duplicate_of: 'duplicate of',
  duplicated_by: 'duplicated by',
};

/** What a person does to relate the open issue to another: the four commands of `⌘K` and the issue menu. */
export type RelationAction = 'blocked_by' | 'blocking' | 'related' | 'duplicate_of';

export const relationActions: readonly {
  action: RelationAction;
  /** The command's title, and the step's chip. */
  title: string;
  step: string;
  /** The side of the open issue that the new relation shows under. */
  side: IssueRelationSide;
}[] = [
  { action: 'blocked_by', title: 'Mark as blocked by…', step: 'Blocked by', side: 'blocked_by' },
  { action: 'blocking', title: 'Mark as blocking…', step: 'Blocking', side: 'blocks' },
  { action: 'related', title: 'Relate to…', step: 'Related to', side: 'related' },
  { action: 'duplicate_of', title: 'Mark as duplicate of…', step: 'Duplicate of', side: 'duplicate_of' },
];

/** The `issue_relation.add` that makes `issueId` read `other` the way `action` says. The pair's direction is the type's. */
export function addRelationArgs(
  action: RelationAction,
  issueId: string,
  otherId: string,
): MutationArgs<'issue_relation.add'> {
  switch (action) {
    case 'blocked_by':
      return { issue_id: otherId, related_issue_id: issueId, type: 'blocks' };
    case 'blocking':
      return { issue_id: issueId, related_issue_id: otherId, type: 'blocks' };
    case 'related':
      return { issue_id: issueId, related_issue_id: otherId, type: 'related' };
    case 'duplicate_of':
      return { issue_id: issueId, related_issue_id: otherId, type: 'duplicate_of' };
  }
}

/**
 * What a screen reader hears once the person's own relation is accepted (#389); `key` is the other issue's ID.
 * `alsoCanceled` is whether a duplicate also cancels the issue (it doesn't when it is Canceled already).
 */
export function relationAddedText(action: RelationAction, key: string, alsoCanceled = true): string {
  switch (action) {
    case 'blocked_by':
      return `Blocked by ${key}`;
    case 'blocking':
      return `Blocking ${key}`;
    case 'related':
      return `Related to ${key}`;
    case 'duplicate_of':
      return alsoCanceled ? `Marked as a duplicate of ${key} and canceled` : `Marked as a duplicate of ${key}`;
  }
}

export const relationRemovedText = (side: IssueRelationSide, key: string) =>
  `Removed relation: ${relationSideWords[side]} ${key}`;
