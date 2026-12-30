/**
 * Document templates and following a document (#810): what the lazy parts of the document page read from the local copy,
 * and the online changes they send. Every change of a template and of a subscription needs a connection; starting a
 * document from a template is an ordinary edit and works offline.
 */
import { DOCUMENT_TEMPLATE_LIMIT, type MutationArgs, type MutationName, type SyncRow } from '@thrustq/shared';
import { mutationOutcome } from '../project/overview';
import { type Query, selectTeams } from '../store/query';
import type { SyncEngine } from '../sync';

/** The person's own choice; without one, whether they made the document or commented on it, as the server rules. */
export function selectDocumentSubscribed(query: Query, userId: string, documentId: string): boolean {
  const own = query.rows('page_subscription').find((row) => row.user_id === userId && row.document_id === documentId);
  if (own) return own.subscribed;
  if (query.row('document', documentId)?.creator_id === userId) return true;
  return query.rows('document_comment').some((row) => row.document_id === documentId && row.author_id === userId);
}

/** The team a document belongs to: its own, or its project's. */
export function selectDocumentTeam(query: Query, documentId: string): SyncRow<'team'> | undefined {
  const row = query.row('document', documentId);
  if (!row) return undefined;
  const teamId = row.team_id ?? (row.project_id ? query.row('project', row.project_id)?.team_id : undefined);
  return teamId ? query.row('team', teamId) : undefined;
}

const byName = (a: SyncRow<'document_template'>, b: SyncRow<'document_template'>) => a.name.localeCompare(b.name);

/** What a document can start from: the workspace's templates and those of its team, by name. */
export function selectUsableDocumentTemplates(query: Query, documentId: string): SyncRow<'document_template'>[] {
  const teamId = selectDocumentTeam(query, documentId)?.id;
  return query
    .rows('document_template')
    .filter((row) => row.team_id === null || row.team_id === teamId)
    .sort(byName);
}

export type DocumentTemplateGroup = {
  /** `null` for the workspace's own. */
  teamId: string | null;
  name: string;
  templates: SyncRow<'document_template'>[];
};

/** The workspace's templates, then each team's. A group with none is left out. */
export function selectDocumentTemplateGroups(query: Query): DocumentTemplateGroup[] {
  const templates = [...query.rows('document_template')].sort(byName);
  return [
    { teamId: null as string | null, name: 'Workspace' },
    ...selectTeams(query).map((team) => ({ teamId: team.id as string | null, name: team.name })),
  ]
    .map((group) => ({ ...group, templates: templates.filter((row) => row.team_id === group.teamId) }))
    .filter((group) => group.templates.length > 0);
}

type OnlineMutation = Extract<
  MutationName,
  'document.subscribe' | 'document.unsubscribe' | `document_template.${string}`
>;

/** Sends one of them and waits for the server: `null` when it was applied, else what to say. Never throws. */
export async function sendDocumentChange<N extends OnlineMutation>(
  engine: Pick<SyncEngine, 'mutate'> | null,
  name: N,
  args: MutationArgs<N>,
): Promise<string | null> {
  const outcome = await mutationOutcome(engine, name, args);
  if (outcome.status === 'applied' || outcome.status === 'elsewhere') return null;
  if (outcome.status === 'rejected') {
    if (outcome.code === 'forbidden') return 'Only owners and admins can change a workspace template.';
    if (outcome.code === 'not_found') return 'This no longer exists, or you can no longer see it.';
    // The form checks what it sends, so what is left of a refused new template is the limit.
    if (outcome.code === 'validation_failed' && name === 'document_template.create') {
      return `A workspace holds at most ${DOCUMENT_TEMPLATE_LIMIT} document templates. Delete one first.`;
    }
  }
  return 'That didn’t save. Try again.';
}
