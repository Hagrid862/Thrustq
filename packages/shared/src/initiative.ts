import { z } from 'zod';

// Initiatives (#709): a goal of the workspace that groups projects. An initiative and its updates are the whole
// workspace's; which projects it holds is each project's own row, so only people who see a project learn that it
// belongs. An initiative may be part of another one (#810).

/** Where an initiative stands. A new one is planned. */
export const initiativeStatusSchema = z.enum(['planned', 'active', 'completed']);

export type InitiativeStatus = z.infer<typeof initiativeStatusSchema>;

/** How deep initiatives nest: an initiative with no parent is the first level (#810). */
export const INITIATIVE_DEPTH_MAX = 5;

type Nested = { readonly id: string; readonly parent_id?: string | null };

/**
 * The initiatives above `id`, the nearest first. A parent that is not among `initiatives` ends the chain, as does one
 * seen already (a copy between two pulls can hold a loop).
 */
export function initiativeAncestors(initiatives: ReadonlyMap<string, Nested>, id: string): string[] {
  const found: string[] = [];
  const seen = new Set([id]);
  let next = initiatives.get(id)?.parent_id;
  while (next && !seen.has(next) && initiatives.has(next)) {
    found.push(next);
    seen.add(next);
    next = initiatives.get(next)?.parent_id;
  }
  return found;
}

/** The initiatives under `id`, level by level: the first list holds its sub-initiatives. */
export function initiativeDescendants(initiatives: ReadonlyMap<string, Nested>, id: string): string[][] {
  const children = new Map<string, string[]>();
  for (const row of initiatives.values()) {
    if (!row.parent_id) continue;
    const siblings = children.get(row.parent_id);
    if (siblings) siblings.push(row.id);
    else children.set(row.parent_id, [row.id]);
  }
  const levels: string[][] = [];
  const seen = new Set([id]);
  let level = [id];
  for (;;) {
    level = level.flatMap((parent) => children.get(parent) ?? []).filter((child) => !seen.has(child));
    if (level.length === 0) return levels;
    for (const child of level) seen.add(child);
    levels.push(level);
  }
}

/**
 * Why `parentId` can't be the parent of `id` (an initiative that may not exist yet), or `null` when it can: not itself
 * or one under it, and the tree stays within `INITIATIVE_DEPTH_MAX` levels.
 */
export function initiativeParentProblem(
  initiatives: ReadonlyMap<string, Nested>,
  id: string,
  parentId: string,
): 'cycle' | 'too_deep' | null {
  const below = initiativeDescendants(initiatives, id);
  if (parentId === id || below.some((level) => level.includes(parentId))) return 'cycle';
  const above = 1 + initiativeAncestors(initiatives, parentId).length;
  return above + 1 + below.length > INITIATIVE_DEPTH_MAX ? 'too_deep' : null;
}
