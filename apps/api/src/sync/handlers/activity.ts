import { activityEvent } from '../../database/schema.js';
import type { MutationContext } from '../mutation.js';

export type ActivityKind = typeof activityEvent.$inferInsert.kind;

/**
 * The Activity writer (data-model.md, "activity_event"): every issue and comment mutation records what it changed
 * through this, in its own transaction, as the person who made the change. One entry per change, never edited (but for
 * `forgetStatusNames` on a move to another team). Returns
 * the entry's id; the caller records its change after all its locks (`changes.upsert(tx, 'activity_event', id)`), as
 * the change writer takes the workspace counter last.
 *
 * `data` is the old and new value of the kind (the table of kinds in the data model). It never holds a project id,
 * prefix or issue number: a viewer who can't see that project would read it (`activity_event_ref` is for that).
 * `commentId` is for the comment kinds only.
 */
export async function writeActivity(
  { tx, actor, external }: Pick<MutationContext, 'tx' | 'actor' | 'external'>,
  issueId: string,
  kind: ActivityKind,
  data: Record<string, unknown>,
  options: { readonly commentId?: string } = {},
): Promise<string> {
  const [event] = await tx
    .insert(activityEvent)
    .values({
      issueId,
      actorId: actor.userId,
      kind,
      data: external ? { ...data, via: external.via } : data,
      commentId: options.commentId ?? null,
    })
    .returning({ id: activityEvent.id });
  if (!event) throw new Error('The activity event was not written');
  return event.id;
}
