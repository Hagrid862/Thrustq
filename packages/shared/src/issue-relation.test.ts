import { describe, expect, it } from 'vitest';
import { canonicalIssueRelation, issueRelationSide, otherIssueOfRelation } from './issue-relation.js';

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
});
