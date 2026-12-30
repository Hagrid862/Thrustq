'use client';

import { useMemo } from 'react';
import { useAttach } from '../attachment/use-attach';
import { selectDocumentViewers } from '../document/documents';
import { useQuery, useRow } from '../store';
import { mentionPeopleOf, useIssueMentionPeople } from '../use-mention-people';
import { type CommentSubject, commentEntity, commentsIndex, repliesIndex, type ThreadComment } from './subject';

export function useSubjectComment(kind: CommentSubject['kind'], id: string): ThreadComment | undefined {
  return useRow(commentEntity(kind), id) as ThreadComment | undefined;
}

/** Comment IDs of an issue or a document, oldest first. */
export function useSubjectCommentIds({ kind, id }: CommentSubject): readonly string[] {
  return useQuery(`comments:${id}`, (query) => query.ids(commentsIndex(kind), id));
}

/** The replies of a thread, by its first comment's ID, oldest first. */
export function useSubjectReplyIds(kind: CommentSubject['kind'], rootId: string): readonly string[] {
  return useQuery(`replies:${rootId}`, (query) => query.ids(repliesIndex(kind), rootId));
}

/** The people the `@` picker offers on a document: those who can see it. */
export function useDocumentMentionPeople(documentId: string) {
  const viewers = useQuery(`document-viewers:${documentId}`, (query) => selectDocumentViewers(query, documentId));
  return useMemo(() => mentionPeopleOf(viewers), [viewers]);
}

/** What a comment's editor needs of what it is on: who it can mention, and how it takes files. */
export function useCommentEditing({ kind, id }: CommentSubject) {
  const attach = useAttach(kind === 'issue' ? { issueId: id } : { documentId: id });
  const ofIssue = useIssueMentionPeople(kind === 'issue' ? id : '');
  const ofDocument = useDocumentMentionPeople(kind === 'document' ? id : '');
  return { attach, mentionPeople: kind === 'issue' ? ofIssue : ofDocument };
}
