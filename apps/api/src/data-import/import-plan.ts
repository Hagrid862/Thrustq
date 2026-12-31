import { IMPORT_MAX_STATES, type ImportPreview } from '@thrustq/shared/data-import';
import { storable } from './import-text.js';
import type { SourceData, SourceIssue, SourcePerson } from './source.js';

// The pure part of an import: what goes under what, and what the preview shows.

export interface Structure {
  /** The issues, a parent before its sub-issues. */
  readonly order: readonly SourceIssue[];
  /** The parent Thrustq keeps, by the issue's external ID. */
  readonly parentOf: ReadonlyMap<string, string>;
  /** The source's parents of an issue, nearest first, as their refs: for the header. */
  readonly ancestorsOf: (issue: SourceIssue) => string[];
}

/**
 * Thrustq has one level of sub-issues (the rule of `scripts/import-core/src/structure.ts`): an issue keeps its parent
 * unless it has sub-issues of its own or its parents loop; then it is top-level and its parents are in its header.
 */
export function planStructure(issues: readonly SourceIssue[]): Structure {
  const byId = new Map(issues.map((issue) => [issue.externalId, issue]));
  const parents = new Map<string, string>();
  for (const issue of issues) {
    const parent = issue.parentExternalId;
    if (parent !== null && parent !== issue.externalId && byId.has(parent)) parents.set(issue.externalId, parent);
  }
  const chain = (id: string): string[] => {
    const seen = new Set([id]);
    const found: string[] = [];
    for (let next = parents.get(id); next !== undefined && !seen.has(next); next = parents.get(next)) {
      found.push(next);
      seen.add(next);
    }
    return found;
  };
  const looped = issues
    .map((issue) => issue.externalId)
    .filter((id) => {
      const above = chain(id);
      const last = above.at(-1) ?? id;
      return parents.get(last) === id;
    });
  const ancestors = new Map(issues.map((issue) => [issue.externalId, chain(issue.externalId)]));
  for (const id of looped) parents.delete(id);
  const withChildren = new Set(parents.values());
  const parentOf = new Map([...parents].filter(([id]) => !withChildren.has(id)));

  const children = new Map<string, SourceIssue[]>();
  for (const issue of issues) {
    const parent = parentOf.get(issue.externalId);
    if (parent !== undefined) children.set(parent, [...(children.get(parent) ?? []), issue]);
  }
  return {
    order: issues
      .filter((issue) => !parentOf.has(issue.externalId))
      .flatMap((issue) => [issue, ...(children.get(issue.externalId) ?? [])]),
    parentOf,
    ancestorsOf: (issue) =>
      (ancestors.get(issue.externalId) ?? []).flatMap((id) => {
        const parent = byId.get(id);
        return parent ? [parent.ref] : [];
      }),
  };
}

export interface Member {
  readonly userId: string;
  readonly name: string;
  readonly email: string;
}

const same = (a: string): string => a.trim().toLowerCase();

/** The member whose email is the person's, else the only one of the person's name. */
function suggestedMember(person: SourcePerson, members: readonly Member[]): string | null {
  const email = person.email ? same(person.email) : null;
  const byEmail = email ? members.find((member) => same(member.email) === email) : undefined;
  if (byEmail) return byEmail.userId;
  const byName = members.filter((member) => member.name !== '' && same(member.name) === same(person.name));
  return byName.length === 1 ? (byName[0]?.userId ?? null) : null;
}

const SAMPLE = 8;

export function buildPreview(
  data: SourceData,
  members: readonly Member[],
  /** The external IDs of the issues an earlier import made. */
  imported: ReadonlySet<string>,
): ImportPreview {
  const counts = new Map<string, number>();
  const count = (key: string) => counts.set(key, (counts.get(key) ?? 0) + 1);
  for (const issue of data.issues) {
    count(`state:${issue.stateKey}`);
    for (const key of issue.labelKeys) count(`label:${key}`);
    if (issue.assigneeKey) count(`person:${issue.assigneeKey}`);
  }
  const structure = planStructure(data.issues);
  return {
    counts: {
      issues: data.issues.length,
      comments: data.issues.reduce((sum, issue) => sum + issue.comments.length, 0),
      subIssues: structure.parentOf.size,
      alreadyImported: data.issues.filter((issue) => imported.has(issue.externalId)).length,
      pullRequestsSkipped: data.pullRequests,
    },
    states: data.states
      .slice(0, IMPORT_MAX_STATES)
      .map((state) => ({ ...state, name: storable(state.name), count: counts.get(`state:${state.key}`) ?? 0 })),
    labels: data.labels.map((label) => ({
      ...label,
      name: storable(label.name),
      count: counts.get(`label:${label.key}`) ?? 0,
    })),
    people: data.people.map((person) => ({
      key: person.key,
      name: storable(person.name),
      count: counts.get(`person:${person.key}`) ?? 0,
      suggestedUserId: suggestedMember(person, members),
    })),
    sample: data.issues.slice(0, SAMPLE).map((issue) => ({
      ref: issue.ref,
      title: storable(issue.title),
      stateKey: issue.stateKey,
      assigneeKey: issue.assigneeKey,
      labelKeys: [...issue.labelKeys],
      priority: issue.priority,
      imported: imported.has(issue.externalId),
    })),
  };
}
