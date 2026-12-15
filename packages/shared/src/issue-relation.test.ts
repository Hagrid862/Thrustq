import { describe, expect, it } from 'vitest';
import {
  canonicalIssueRelation,
  issueRelationKeyFromSide,
  issueRelationSide,
  issueRelationSideSchema,
  otherIssueOfRelation,
} from './issue-relation.js';

const LOW = '01939000-0000-7000-8000-0000000000d1';
const HIGH = '01939000-0000-7000-8000-0000000000d2';

describe('issue relations', () => {
  it('puts a related pair in id order and leaves the direction of the others alone', () => {
    expect(canonicalIssueRelation({ issue_id: HIGH, related_issue_id: LOW, type: 'related' })).toEqual({
      issue_id: LOW,
      related_issue_id: HIGH,
      type: 'related',
    });
    const inOrder = { issue_id: LOW, related_issue_id: HIGH, type: 'related' } as const;
    expect(canonicalIssueRelation(inOrder)).toBe(inOrder);
    for (const type of ['blocks', 'duplicate_of'] as const) {
      const turned = { issue_id: HIGH, related_issue_id: LOW, type };
      expect(canonicalIssueRelation(turned)).toBe(turned);
    }
  });

  it('keeps the other fields of what it is given', () => {
    const row = { id: 'x', issue_id: HIGH, related_issue_id: LOW, type: 'related' as const };
    expect(canonicalIssueRelation(row)).toEqual({ id: 'x', issue_id: LOW, related_issue_id: HIGH, type: 'related' });
  });

  it('reads each type from each side', () => {
    expect(issueRelationSide({ issue_id: LOW, related_issue_id: HIGH, type: 'blocks' }, LOW)).toBe('blocks');
    expect(issueRelationSide({ issue_id: LOW, related_issue_id: HIGH, type: 'blocks' }, HIGH)).toBe('blocked_by');
    expect(issueRelationSide({ issue_id: LOW, related_issue_id: HIGH, type: 'duplicate_of' }, LOW)).toBe(
      'duplicate_of',
    );
    expect(issueRelationSide({ issue_id: LOW, related_issue_id: HIGH, type: 'duplicate_of' }, HIGH)).toBe(
      'duplicated_by',
    );
    expect(issueRelationSide({ issue_id: LOW, related_issue_id: HIGH, type: 'related' }, LOW)).toBe('related');
    expect(issueRelationSide({ issue_id: LOW, related_issue_id: HIGH, type: 'related' }, HIGH)).toBe('related');
  });

  it('answers null for an issue the relation is not about', () => {
    const relation = { issue_id: LOW, related_issue_id: HIGH, type: 'blocks' } as const;
    expect(issueRelationSide(relation, 'someone-else')).toBeNull();
    expect(otherIssueOfRelation(relation, 'someone-else')).toBeNull();
    expect(otherIssueOfRelation(relation, LOW)).toBe(HIGH);
    expect(otherIssueOfRelation(relation, HIGH)).toBe(LOW);
  });

  it('turns a side into the stored columns, so that the issue reads the relation as it was given', () => {
    expect(issueRelationKeyFromSide('blocks', LOW, HIGH)).toEqual({
      issue_id: LOW,
      related_issue_id: HIGH,
      type: 'blocks',
    });
    expect(issueRelationKeyFromSide('blocked_by', LOW, HIGH)).toEqual({
      issue_id: HIGH,
      related_issue_id: LOW,
      type: 'blocks',
    });
    expect(issueRelationKeyFromSide('duplicate_of', HIGH, LOW)).toEqual({
      issue_id: HIGH,
      related_issue_id: LOW,
      type: 'duplicate_of',
    });
    expect(issueRelationKeyFromSide('duplicated_by', HIGH, LOW)).toEqual({
      issue_id: LOW,
      related_issue_id: HIGH,
      type: 'duplicate_of',
    });
    // A related pair is in id order whichever end names it.
    for (const [own, other] of [
      [LOW, HIGH],
      [HIGH, LOW],
    ] as const) {
      expect(issueRelationKeyFromSide('related', own, other)).toEqual({
        issue_id: LOW,
        related_issue_id: HIGH,
        type: 'related',
      });
    }
  });

  it('round-trips every side: the issue that asked reads back what it said, the other reads it turned around', () => {
    const turned = {
      blocks: 'blocked_by',
      blocked_by: 'blocks',
      related: 'related',
      duplicate_of: 'duplicated_by',
      duplicated_by: 'duplicate_of',
    } as const;
    for (const side of issueRelationSideSchema.options) {
      const key = issueRelationKeyFromSide(side, HIGH, LOW);
      expect(issueRelationSide(key, HIGH), side).toBe(side);
      expect(issueRelationSide(key, LOW), side).toBe(turned[side]);
    }
  });
});
