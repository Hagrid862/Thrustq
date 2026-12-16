// The structure rule every source shares. Sources nest issues as deep as they like (GitHub sub-issues, Linear parents,
// Jira sub-tasks under epics); Thrustq has one level: an issue is top-level or the sub-issue of a top-level issue, in
// the same project. Pure, so the dry run prints exactly what the real run would do.

export interface Linked {
  /** The id the source gives the issue. */
  readonly ref: string;
  /** The parent as the source has it, or null. A parent that is not among the issues is ignored. */
  readonly parentRef: string | null;
}

export interface Structure {
  /** The parent Thrustq keeps, by ref: null for a top-level issue. */
  readonly parentOf: ReadonlyMap<string, string | null>;
  /** The refs of the source's parents of an issue, nearest first, for the description header. */
  readonly ancestorsOf: (ref: string) => string[];
  /** Issues whose source parent Thrustq could not keep (the issue has sub-issues of its own), in input order. */
  readonly dropped: readonly string[];
  /** The order to make them in: a top-level issue, then its sub-issues, so a limit never cuts a sub-issue from its parent. */
  readonly order: readonly string[];
}

/**
 * An issue keeps its source parent as its Thrustq parent unless it has sub-issues of its own: then it is top-level,
 * and the parent is only named in its header. The deepest links, which are the pairs people work on, are kept. An
 * issue that is its own ancestor (a text link can say anything) loses its parent, which breaks the loop. Issues come in
 * the order the source wants them made; a top-level issue is followed by its sub-issues in that same order.
 */
export function planStructure(issues: readonly Linked[]): Structure {
  const known = new Set(issues.map((issue) => issue.ref));
  const parents = new Map<string, string | null>();
  for (const issue of issues) {
    const parent = issue.parentRef;
    parents.set(issue.ref, parent !== null && parent !== issue.ref && known.has(parent) ? parent : null);
  }
  // The chain of parents of an issue, nearest first. It stops at a repeat, so a loop never runs for ever.
  const chain = (ref: string): string[] => {
    const seen = new Set<string>([ref]);
    const out: string[] = [];
    let current = parents.get(ref) ?? null;
    while (current !== null && !seen.has(current)) {
      out.push(current);
      seen.add(current);
      current = parents.get(current) ?? null;
    }
    return out;
  };
  const inCycle = (ref: string): boolean => {
    const seen = new Set<string>();
    let current = parents.get(ref) ?? null;
    while (current !== null && !seen.has(current)) {
      if (current === ref) return true;
      seen.add(current);
      current = parents.get(current) ?? null;
    }
    return false;
  };
  for (const issue of issues) if (inCycle(issue.ref)) parents.set(issue.ref, null);
  const hasChildren = new Set<string>();
  for (const parent of parents.values()) if (parent !== null) hasChildren.add(parent);

  const parentOf = new Map<string, string | null>();
  const dropped: string[] = [];
  for (const issue of issues) {
    const parent = parents.get(issue.ref) ?? null;
    const kept = parent !== null && !hasChildren.has(issue.ref);
    if (parent !== null && !kept) dropped.push(issue.ref);
    parentOf.set(issue.ref, kept ? parent : null);
  }

  const children = new Map<string, string[]>();
  const top: string[] = [];
  for (const issue of issues) {
    const parent = parentOf.get(issue.ref) ?? null;
    if (parent === null) top.push(issue.ref);
    else children.set(parent, [...(children.get(parent) ?? []), issue.ref]);
  }
  return {
    parentOf,
    ancestorsOf: chain,
    dropped,
    order: top.flatMap((ref) => [ref, ...(children.get(ref) ?? [])]),
  };
}
