import { z } from 'zod';

// Issue relations (docs/roadmap-post-mvp.md, decision P15): blocks, related, duplicate of. A relation is one row for
// a pair of issues and a type, and it is stored once for both sides. This file holds the pure rules, so the API and
// every client agree on how a pair is stored and how each side reads it.

/** `blocks`: `issue_id` blocks `related_issue_id`. `duplicate_of`: `issue_id` is a duplicate of `related_issue_id`. */
export const issueRelationTypeSchema = z.enum(['blocks', 'related', 'duplicate_of']);

export type IssueRelationType = z.infer<typeof issueRelationTypeSchema>;

/** How one issue reads a relation: the type, turned around for the other side ("blocked by", "duplicated by"). */
export const issueRelationSideSchema = z.enum(['blocks', 'blocked_by', 'related', 'duplicate_of', 'duplicated_by']);

export type IssueRelationSide = z.infer<typeof issueRelationSideSchema>;

/** The columns that name a relation. A row of the `issue_relation` table has them too. */
export interface IssueRelationKey {
  readonly issue_id: string;
  readonly related_issue_id: string;
  readonly type: IssueRelationType;
}

/**
 * The way a relation is stored: `related` has no direction, so its pair is put in id order, and `A related B` and
 * `B related A` are one row. `blocks` and `duplicate_of` keep the direction they were given.
 */
export function canonicalIssueRelation<T extends IssueRelationKey>(key: T): T {
  if (key.type !== 'related' || key.issue_id <= key.related_issue_id) return key;
  return { ...key, issue_id: key.related_issue_id, related_issue_id: key.issue_id };
}

/** How the issue `issueId` reads `relation`, or `null` when the relation is not about that issue. */
export function issueRelationSide(relation: IssueRelationKey, issueId: string): IssueRelationSide | null {
  const own = relation.issue_id === issueId;
  if (!own && relation.related_issue_id !== issueId) return null;
  switch (relation.type) {
    case 'blocks':
      return own ? 'blocks' : 'blocked_by';
    case 'duplicate_of':
      return own ? 'duplicate_of' : 'duplicated_by';
    case 'related':
      return 'related';
  }
}

/** The issue on the other end of `relation`, seen from `issueId`. */
export function otherIssueOfRelation(relation: IssueRelationKey, issueId: string): string | null {
  if (relation.issue_id === issueId) return relation.related_issue_id;
  return relation.related_issue_id === issueId ? relation.issue_id : null;
}

/**
 * The columns of a relation as `issue_relation.add` and `.remove` take them, for `issueId` reading it as `side`: "A
 * blocked by B" is "B blocks A", "A duplicated by B" is "B is a duplicate of A". The API and the MCP take a relation
 * from the side of the issue they are looking at, so this is the one place that turns it around.
 */
export function issueRelationKeyFromSide(side: IssueRelationSide, issueId: string, otherId: string): IssueRelationKey {
  switch (side) {
    case 'blocks':
      return { issue_id: issueId, related_issue_id: otherId, type: 'blocks' };
    case 'blocked_by':
      return { issue_id: otherId, related_issue_id: issueId, type: 'blocks' };
    case 'duplicate_of':
      return { issue_id: issueId, related_issue_id: otherId, type: 'duplicate_of' };
    case 'duplicated_by':
      return { issue_id: otherId, related_issue_id: issueId, type: 'duplicate_of' };
    case 'related':
      return canonicalIssueRelation({ issue_id: issueId, related_issue_id: otherId, type: 'related' });
  }
}
