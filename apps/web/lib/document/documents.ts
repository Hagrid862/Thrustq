/**
 * The documents (#710) of the local copy as the pages list them: the places a person has, the tree in each, one
 * document with those above it, and the search over their titles and text. Pure selectors, so they work offline and
 * list only what the person may see (the permission rule, checked again on the copy as the sidebar does).
 */
import {
  DOCUMENT_MAX_DEPTH,
  fold,
  type MatchRange,
  MIN_TEXT_WORD,
  matchRanges,
  type SyncRow,
  searchNeedle,
  snippetWithRanges,
} from '@thrustq/shared';
import { plainMarkdown } from '../markdown-plain';
import { projectLabel, sharedProjectNames } from '../project/labels';
import {
  canSeeProject,
  personLabel,
  type Query,
  selectProjectViewers,
  selectVisibleTeams,
  selectWorkspaceRole,
} from '../store/query';

export type DocumentPlace = { teamId: string | null; projectId: string | null };

/** A place a document can be, with its name. */
export type PlaceOption = DocumentPlace & {
  key: string;
  name: string;
  /** An archived project: its documents are read only, and none can be put there. */
  archived: boolean;
};

export type DocumentNode = { document: SyncRow<'document'>; depth: number };
export type DocumentGroup = PlaceOption & { nodes: DocumentNode[] };

export const UNTITLED = 'Untitled';

export const placeKey = ({ teamId, projectId }: DocumentPlace): string =>
  projectId ? `project:${projectId}` : teamId ? `team:${teamId}` : 'workspace';

export const placeOf = (row: SyncRow<'document'>): DocumentPlace => ({
  teamId: row.team_id,
  projectId: row.project_id,
});

/**
 * The places the person sees: the workspace, unless they are a guest, then each team they can see with its projects
 * after it.
 */
export function selectDocumentPlaces(query: Query, userId: string): PlaceOption[] {
  const role = selectWorkspaceRole(query, userId);
  if (role === null) return [];
  const projects = query
    .rows('project')
    .filter((project) => canSeeProject(query, project, userId, role))
    .sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
  // Every team has a Triage project: the menus and headings that list places tell two of one name apart.
  const shared = sharedProjectNames(projects);
  const places: PlaceOption[] =
    role === 'guest' ? [] : [{ key: 'workspace', teamId: null, projectId: null, name: 'Workspace', archived: false }];
  for (const team of selectVisibleTeams(query, userId)) {
    places.push({ key: `team:${team.id}`, teamId: team.id, projectId: null, name: team.name, archived: false });
    for (const project of projects) {
      if (project.team_id !== team.id) continue;
      places.push({
        key: `project:${project.id}`,
        teamId: null,
        projectId: project.id,
        name: projectLabel(project, shared, team.name),
        archived: project.archived_at !== null,
      });
    }
  }
  return places;
}

const byTitle = (a: SyncRow<'document'>, b: SyncRow<'document'>) =>
  a.title.localeCompare(b.title) || (a.id < b.id ? -1 : 1);

/** The documents of one place as a tree, in reading order. One whose parent isn't here stands at the top. */
export function treeOf(rows: readonly SyncRow<'document'>[]): DocumentNode[] {
  const ids = new Set(rows.map((row) => row.id));
  const children = new Map<string | null, SyncRow<'document'>[]>();
  for (const row of rows) {
    const parent = row.parent_id !== null && ids.has(row.parent_id) ? row.parent_id : null;
    const group = children.get(parent);
    if (group) group.push(row);
    else children.set(parent, [row]);
  }
  const nodes: DocumentNode[] = [];
  const walk = (parent: string | null, depth: number) => {
    // The server keeps the tree; a copy halfway between two pulls must not loop.
    if (depth >= DOCUMENT_MAX_DEPTH) return;
    for (const document of (children.get(parent) ?? []).sort(byTitle)) {
      nodes.push({ document, depth });
      walk(document.id, depth + 1);
    }
  };
  walk(null, 0);
  return nodes;
}

function byPlace(rows: readonly SyncRow<'document'>[]): Map<string, SyncRow<'document'>[]> {
  const places = new Map<string, SyncRow<'document'>[]>();
  for (const row of rows) {
    const key = placeKey(placeOf(row));
    const group = places.get(key);
    if (group) group.push(row);
    else places.set(key, [row]);
  }
  return places;
}

/** The places that hold documents, with their trees. `teamId`: that team and its projects only. */
export function selectDocumentGroups(query: Query, userId: string, teamId?: string): DocumentGroup[] {
  const rows = byPlace(query.rows('document'));
  return selectDocumentPlaces(query, userId).flatMap((place) => {
    if (teamId !== undefined) {
      const of = place.projectId ? query.row('project', place.projectId)?.team_id : place.teamId;
      if (of !== teamId) return [];
    }
    const mine = rows.get(place.key);
    return mine ? [{ ...place, nodes: treeOf(mine) }] : [];
  });
}

/** The tree of one place. */
export function selectPlaceDocuments(query: Query, place: DocumentPlace): DocumentNode[] {
  return treeOf(byPlace(query.rows('document')).get(placeKey(place)) ?? []);
}

/** A test of whether the person sees a document's place. */
function visibility(query: Query, userId: string): (row: SyncRow<'document'>) => boolean {
  const places = new Set(selectDocumentPlaces(query, userId).map((place) => place.key));
  return (row) => places.has(placeKey(placeOf(row)));
}

/** The document, if it is in the copy and the person sees its place. */
export function selectDocument(query: Query, userId: string, documentId: string): SyncRow<'document'> | undefined {
  const row = query.row('document', documentId);
  return row && visibility(query, userId)(row) ? row : undefined;
}

/** The documents above this one, the top one first. */
export function selectAncestors(query: Query, documentId: string): SyncRow<'document'>[] {
  const above: SyncRow<'document'>[] = [];
  let parentId = query.row('document', documentId)?.parent_id;
  while (parentId && above.length < DOCUMENT_MAX_DEPTH) {
    const parent = query.row('document', parentId);
    if (!parent) break;
    above.unshift(parent);
    parentId = parent.parent_id;
  }
  return above;
}

/** The documents directly under this one, by title. */
export function selectSubDocuments(query: Query, documentId: string): SyncRow<'document'>[] {
  return query
    .rows('document')
    .filter((row) => row.parent_id === documentId)
    .sort(byTitle);
}

/** The IDs of everything under the document. */
export function descendantIds(rows: readonly SyncRow<'document'>[], documentId: string): Set<string> {
  const found = new Set<string>();
  let parents = new Set([documentId]);
  for (let level = 0; parents.size > 0 && level < DOCUMENT_MAX_DEPTH; level++) {
    const next = new Set<string>();
    for (const row of rows) if (row.parent_id !== null && parents.has(row.parent_id)) next.add(row.id);
    for (const id of next) found.add(id);
    parents = next;
  }
  return found;
}

export function selectDocumentArchived(query: Query, documentId: string): boolean {
  const projectId = query.row('document', documentId)?.project_id;
  return !!projectId && query.row('project', projectId)?.archived_at != null;
}

/** The name of a document's place. `''` while it isn't in the copy. */
export function selectPlaceName(query: Query, place: DocumentPlace): string {
  if (place.projectId) {
    const project = query.row('project', place.projectId);
    if (!project) return '';
    return projectLabel(project, sharedProjectNames(query.rows('project')), query.row('team', project.team_id)?.name);
  }
  if (place.teamId) return query.row('team', place.teamId)?.name ?? '';
  return 'Workspace';
}

/** Who can see the document (the `@` picker of its text and comments): current members who see its place. */
export function selectDocumentViewers(query: Query, documentId: string): SyncRow<'user'>[] {
  const row = query.row('document', documentId);
  if (!row) return [];
  if (row.project_id) return selectProjectViewers(query, row.project_id);
  const members = query.ids(row.team_id ? 'currentOwnersByWorkspace' : 'currentMembersByWorkspace', row.workspace_id);
  const userIds = new Set(members.flatMap((id) => query.row('workspace_member', id)?.user_id ?? []));
  if (row.team_id) {
    for (const id of query.ids('teamMembersByTeam', row.team_id)) {
      const userId = query.row('team_member', id)?.user_id;
      const membership = userId ? query.lookup('workspaceMemberByUser', userId) : undefined;
      if (userId && membership && query.row('workspace_member', membership)?.removed_at === null) userIds.add(userId);
    }
  }
  return [...userIds]
    .flatMap((id) => query.row('user', id) ?? [])
    .sort((a, b) => personLabel(a).localeCompare(personLabel(b)) || (a.id < b.id ? -1 : 1));
}

export type DocumentHit = {
  document: SyncRow<'document'>;
  place: string;
  titleRanges: MatchRange[];
  /** Set when not every word is in the title: where the text has them. */
  match?: { snippet: string; ranges: MatchRange[] };
};

const folded = new WeakMap<SyncRow<'document'>, { title: string; content?: string }>();

function foldedOf(row: SyncRow<'document'>) {
  let entry = folded.get(row);
  if (!entry) {
    entry = { title: fold(row.title) };
    folded.set(row, entry);
  }
  return entry;
}

/**
 * The documents the words find: every word is in the title or the text. Matches in the title alone come first, then the
 * last changed. As for issues, a word of one letter looks in titles only.
 */
export function searchDocuments(query: Query, userId: string, text: string, limit: number): DocumentHit[] {
  const needle = searchNeedle(text);
  if (!needle) return [];
  const visible = visibility(query, userId);
  const found: { row: SyncRow<'document'>; inTitle: boolean }[] = [];
  for (const row of query.rows('document')) {
    if (!visible(row)) continue;
    const entry = foldedOf(row);
    const rest = needle.words.filter((word) => !entry.title.includes(word));
    if (rest.length > 0) {
      if (rest.some((word) => word.length < MIN_TEXT_WORD)) continue;
      entry.content ??= fold(row.content);
      const content = entry.content;
      if (!rest.every((word) => content.includes(word))) continue;
    }
    found.push({ row, inTitle: rest.length === 0 });
  }
  return found
    .sort(
      (a, b) =>
        Number(b.inTitle) - Number(a.inTitle) ||
        b.row.updated_at.localeCompare(a.row.updated_at) ||
        (a.row.id < b.row.id ? -1 : 1),
    )
    .slice(0, limit)
    .map(({ row, inTitle }) => ({
      document: row,
      place: selectPlaceName(query, placeOf(row)),
      titleRanges: matchRanges(row.title, needle.words),
      ...(!inTitle && { match: snippetWithRanges(plainMarkdown(row.content), needle.words) }),
    }));
}
