/**
 * The dangling rule (sync-protocol.md, Dangling mutations): after every applied pull and after every rejection or
 * local drop, walk the queue in order with the set `C` of IDs created by the entries kept. An entry is dangling when
 * one of its anchors is neither in the confirmed copy nor in `C`; it is dropped, rolled back and noticed. The server
 * tracks no dependencies, so this one rule covers purges, dependants of a rejected create and deleted comments.
 *
 * Pure and synchronous: `exists` answers whether a row is in the confirmed copy. The engine looks the anchors up
 * first, then runs it inside the local transaction that removes the entries.
 */
import type { SyncEntity } from '@thrustq/shared';

/** The arguments that name a row an entry needs, and the table it lives in. Label and user IDs are not anchors. */
const ANCHORS = [
  ['issue_id', 'issue'],
  ['related_issue_id', 'issue'],
  ['comment_id', 'comment'],
  ['notification_id', 'notification'],
  ['project_id', 'project'],
  ['team_id', 'team'],
  ['cycle_id', 'cycle'],
  ['saved_view_id', 'saved_view'],
  ['parent_id', 'issue'],
  ['milestone_id', 'milestone'],
  ['project_update_id', 'project_update'],
] as const satisfies readonly (readonly [string, SyncEntity])[];

/** Mutations whose `id` is a row they create. */
const CREATES_ID = new Set([
  'issue.create',
  'comment.create',
  'label.create',
  'saved_view.create',
  'team.create',
  'project.create',
  'milestone.create',
  'project_update.create',
  'project_update_comment.create',
]);

export type Anchor = { entity: SyncEntity; id: string };

type Entry = { name: string; args: Record<string, unknown> };

const isId = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

/** The IDs an entry creates: `id` of the creates, and the default project of `team.create`. */
export function createdIds(entry: Entry): string[] {
  if (!CREATES_ID.has(entry.name)) return [];
  const ids = isId(entry.args.id) ? [entry.args.id] : [];
  const defaultProject = entry.args.default_project;
  if (entry.name === 'team.create' && defaultProject && typeof defaultProject === 'object') {
    const projectId = (defaultProject as Record<string, unknown>).id;
    if (isId(projectId)) ids.push(projectId);
  }
  return ids;
}

const NO_ANCHORS = new Set(['saved_view.create', 'issue.delete', 'issue.restore', 'notification.delete']);

/**
 * The rows an entry needs. Not anchors: the IDs it creates, `parent_id: null`, `project_id` / `team_id` of
 * `saved_view.create` (a view of a lost project simply matches nothing), the issue of `issue.delete` and
 * `issue.restore`: a deleted issue is in no confirmed copy, and the server answers a repeated delete as a no-op,
 * and the notification of `notification.delete`: another device may have deleted it, and that is a no-op too.
 */

export function anchorsOf(entry: Entry): Anchor[] {
  if (NO_ANCHORS.has(entry.name)) return [];
  const own = new Set(createdIds(entry));
  const anchors: Anchor[] = [];
  for (const [key, table] of ANCHORS) {
    // `parent_id` of a label names its group, and label IDs are not anchors (#697).
    if (key === 'parent_id' && (entry.name === 'label.create' || entry.name === 'label.update')) continue;
    // A new issue outlives its milestone: the server makes it without one and says so (`milestone_dropped`).
    if (key === 'milestone_id' && entry.name === 'issue.create') continue;
    // `parent_id` of a comment names the first comment of its thread (#695), not a parent issue.
    let entity: SyncEntity = entry.name === 'comment.create' && key === 'parent_id' ? 'comment' : table;
    // The `comment_id` of a project update's mutations names a comment of an update, which has a table of its own.
    if (key === 'comment_id' && entry.name.startsWith('project_update_')) entity = 'project_update_comment';
    const value = entry.args[key];
    if (isId(value) && !own.has(value)) anchors.push({ entity, id: value });
  }
  return anchors;
}

/**
 * The entries of `queue` (in queue order) that are dangling. Entries in `keep` are never dropped (`applied` ones:
 * the server confirmed them, and their mutator does nothing without its target), but their creates count.
 * `onDangling` hears which anchor each dropped entry lost.
 */
export function findDangling<T extends Entry>(
  queue: readonly T[],
  exists: (anchor: Anchor) => boolean,
  keep: (entry: T) => boolean = () => false,
  onDangling?: (entry: T, anchor: Anchor) => void,
): T[] {
  const created = new Set<string>();
  const dangling: T[] = [];
  for (const entry of queue) {
    let lost = false;
    if (!keep(entry)) {
      for (const anchor of anchorsOf(entry)) {
        if (created.has(anchor.id) || exists(anchor)) continue;
        onDangling?.(entry, anchor);
        lost = true;
        break;
      }
    }
    if (lost) {
      dangling.push(entry);
      continue;
    }
    for (const createdId of createdIds(entry)) created.add(createdId);
  }
  return dangling;
}
