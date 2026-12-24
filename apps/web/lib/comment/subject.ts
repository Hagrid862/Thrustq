/**
 * What a comment thread is on: an issue, or a document (#710). The thread, its comments and the comment box are one set
 * of components; what differs between the two (the rows, the indexes, the mutations) is here.
 */
import type { MutationArgs, MutationName, SyncRow } from '@thrustq/shared';
import type { MutationHandle } from '../sync';

export type CommentSubject = { kind: 'issue' | 'document'; id: string };

export type ThreadComment = SyncRow<'comment'> | SyncRow<'document_comment'>;

type Mutate = <N extends MutationName>(name: N, args: MutationArgs<N>) => Promise<MutationHandle | null>;

export const subjectOf = (comment: ThreadComment): CommentSubject =>
  'document_id' in comment ? { kind: 'document', id: comment.document_id } : { kind: 'issue', id: comment.issue_id };

export const commentEntity = (kind: CommentSubject['kind']) => (kind === 'issue' ? 'comment' : 'document_comment');
export const commentsIndex = (kind: CommentSubject['kind']) =>
  kind === 'issue' ? 'commentsByIssue' : 'commentsByDocument';
export const repliesIndex = (kind: CommentSubject['kind']) =>
  kind === 'issue' ? 'repliesByComment' : 'repliesByDocumentComment';

export function createComment(
  mutate: Mutate,
  { kind, id: subjectId }: CommentSubject,
  { id, body, parentId }: { id: string; body: string; parentId: string | undefined },
): Promise<MutationHandle | null> {
  const rest = { id, body, ...(parentId !== undefined && { parent_id: parentId }) };
  return kind === 'issue'
    ? mutate('comment.create', { ...rest, issue_id: subjectId })
    : mutate('document_comment.create', { ...rest, document_id: subjectId });
}

export function editComment(mutate: Mutate, comment: ThreadComment, body: string): Promise<MutationHandle | null> {
  return 'document_id' in comment
    ? mutate('document_comment.edit', { document_comment_id: comment.id, body })
    : mutate('comment.edit', { comment_id: comment.id, body });
}

export function deleteComment(mutate: Mutate, comment: ThreadComment): Promise<MutationHandle | null> {
  return 'document_id' in comment
    ? mutate('document_comment.delete', { document_comment_id: comment.id })
    : mutate('comment.delete', { comment_id: comment.id });
}

export function resolveComment(
  mutate: Mutate,
  kind: CommentSubject['kind'],
  commentId: string,
  resolved: boolean,
): Promise<MutationHandle | null> {
  return kind === 'issue'
    ? mutate('comment.set_resolved', { comment_id: commentId, resolved })
    : mutate('document_comment.set_resolved', { document_comment_id: commentId, resolved });
}
