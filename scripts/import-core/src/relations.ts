import type { PlannedIssue, PlannedRelation } from './source.ts';

// The relations every source shares. A source lists them on the issues, as each issue reads them, so most are listed
// twice (`blocks` on one end, `blocked_by` on the other). Here each one comes out once, in the form Thrustq stores it.

export interface Relation {
  /** The ref of the issue the relation is written on: the one that blocks, or the duplicate. */
  readonly from: string;
  readonly type: 'blocks' | 'related' | 'duplicate_of';
  /** The ref of the other issue. */
  readonly to: string;
}

/** How a relation reads in a progress line and a report: `ENG-1 blocks ENG-4`. */
export const RELATION_WORDS: Readonly<Record<Relation['type'], string>> = {
  blocks: 'blocks',
  related: 'is related to',
  duplicate_of: 'is a duplicate of',
};

function canonical(ref: string, relation: PlannedRelation): Relation {
  const other = relation.ref;
  switch (relation.type) {
    case 'blocked_by':
      return { from: other, type: 'blocks', to: ref };
    case 'duplicated_by':
      return { from: other, type: 'duplicate_of', to: ref };
    case 'related':
      // No direction: the same pair from either end is one relation, with one key.
      return ref < other ? { from: ref, type: 'related', to: other } : { from: other, type: 'related', to: ref };
    default:
      return { from: ref, type: relation.type, to: other };
  }
}

/** The relations the issues list, each once, in the order they are first listed. An issue has none with itself. */
export function planRelations(issues: readonly PlannedIssue[]): Relation[] {
  const found = new Map<string, Relation>();
  for (const issue of issues) {
    for (const listed of issue.relations ?? []) {
      if (listed.ref === issue.ref) continue;
      const relation = canonical(issue.ref, listed);
      found.set(JSON.stringify([relation.from, relation.type, relation.to]), relation);
    }
  }
  return [...found.values()];
}
