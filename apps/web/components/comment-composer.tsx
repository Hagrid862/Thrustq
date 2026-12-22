'use client';

import { bodySchema, MARKDOWN_MAX_LENGTH } from '@thrustq/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  addPendingPost,
  announceReturnedText,
  clearCommentDraft,
  onReturnedText,
  pendingPosts,
  readCommentDraft,
  takePendingPost,
  writeCommentDraft,
} from '../lib/issue/comment-drafts';
import { useIssueMutation } from '../lib/issue/use-issue-mutation';
import { uuid7 } from '../lib/local-db/uuid7';
import { useCommentIds, useStore } from '../lib/store';
import { useSyncEngine, useSyncIdentity } from '../lib/sync/provider';
import { toast } from '../lib/toast';
import { useIssueMentionPeople } from '../lib/use-mention-people';
import { Button } from './button';
import { MarkdownEditor } from './markdown-editor';

type Props = {
  issueId: string;
  /** The project is archived: the server would refuse every comment, so the box says so and stays closed. */
  archived?: boolean;
};

/**
 * The comment box (components.md `issue/composer`, F13): "Add a comment…" and a primary "Comment" button, disabled while
 * the text is empty. `⌘Enter` posts. The comment is in the thread before the server answers and, offline, waits in the
 * queue (`comment.create`). The text is kept in a draft per person and issue, so a reload, or a post the server refused
 * (lost access, archived), doesn't lose it: a refused text comes back into the box, with a notice.
 */
export function CommentComposer({ issueId, archived = false }: Props) {
  const identity = useSyncIdentity();
  const engine = useSyncEngine();
  const { canEdit, mutate } = useIssueMutation();
  const mentionPeople = useIssueMentionPeople(issueId);
  const owner = useMemo(
    () => (identity ? { userId: identity.userId, workspaceId: identity.workspaceId, issueId } : null),
    [identity, issueId],
  );
  const [text, setText] = useState(() => (owner ? readCommentDraft(owner) : ''));
  const [notice, setNotice] = useState<string | null>(null);
  const textRef = useRef(text);
  /** Counts the posts of this page that another tab got the answer to: they are judged like an earlier page's. */
  const [handedOver, setHandedOver] = useState(0);
  const mounted = useRef(true);
  const loadedFor = useRef(owner ? issueId : null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // The identity arrived after the first render (a copy that opened late): read the draft then, unless typing started.
  useEffect(() => {
    if (!owner || loadedFor.current === issueId) return;
    loadedFor.current = issueId;
    if (textRef.current !== '') return;
    const draft = readCommentDraft(owner);
    textRef.current = draft;
    setText(draft);
  }, [owner, issueId]);

  const change = (value: string) => {
    textRef.current = value;
    setText(value);
    setNotice(null);
    if (owner) writeCommentDraft(owner, value);
  };

  const writable = canEdit && !archived;
  const empty = text.trim() === '';

  /** A refused text goes into the box, ahead of what was typed since, and stays a draft (F13). */
  const takeBack = useCallback(
    (body: string) => {
      const current = textRef.current;
      const restored = current === '' ? body : `${body}\n\n${current}`;
      if (owner) writeCommentDraft(owner, restored);
      textRef.current = restored;
      setText(restored);
      setNotice('Your comment wasn’t posted. The text is still here.');
    },
    [owner],
  );

  // A text another tab got back belongs in this box too: typing here would save a draft without it.
  useEffect(() => (owner ? onReturnedText(owner, takeBack) : undefined), [owner, takeBack]);

  /** Takes a refused text back, here and in the open boxes of other tabs. Only for a box that is on screen. */
  const restore = useCallback(
    (body: string) => {
      takeBack(body);
      if (owner) announceReturnedText(owner, body);
    },
    [owner, takeBack],
  );

  // Posts of an earlier page (reloaded while the comment waited in the queue): once the comment is confirmed the
  // record is dropped; once it is gone from the thread without being confirmed, the server refused it. Only the records
  // that were there when this page opened are judged, and this page's posts that another tab got the answer to: the
  // others are settled by `handle.settled`, and another tab's later record is that tab's. (A comment the person deleted
  // on another device before this page opened looks refused too, and its text comes back: rare, and the person can
  // clear it.)
  const store = useStore();
  const ids = useCommentIds(issueId);
  const judged = useRef<Set<string> | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `handedOver` says that `judged` grew.
  useEffect(() => {
    if (!owner) return;
    judged.current ??= new Set(pendingPosts(owner).map(([commentId]) => commentId));
    const stops: (() => void)[] = [];
    for (const commentId of judged.current) {
      if (store.confirmed.comment.has(commentId)) takePendingPost(owner, commentId);
      // Not in the thread may only mean this tab has not read it: another tab's comment waits in the shared queue
      // (#579), and may be refused later, so it is watched. Without an engine the queue can't be asked, so the record
      // waits.
      else if (engine && !ids.includes(commentId)) {
        stops.push(
          engine.watchComment(commentId, (hold) => {
            if (hold === 'queued') return;
            const body = takePendingPost(owner, commentId);
            if (hold === 'gone' && body !== null) restore(body);
          }),
        );
      }
    }
    return () => {
      for (const stop of stops) stop();
    };
  }, [owner, ids, store, restore, engine, handedOver]);

  const post = useCallback(async () => {
    const body = textRef.current;
    if (!writable || body.trim() === '') return;
    if (!bodySchema.safeParse(body).success) {
      toast(`A comment can’t be longer than ${MARKDOWN_MAX_LENGTH.toLocaleString('en-US')} characters.`);
      return;
    }
    const commentId = uuid7();
    const sent = mutate('comment.create', { id: commentId, issue_id: issueId, body });
    // The box empties before the queue has the comment: from this moment a reload brings the comment back (#566), so a
    // text still in the box or the draft could be posted a second time.
    textRef.current = '';
    setText('');
    setNotice(null);
    if (owner) {
      clearCommentDraft(owner);
      addPendingPost(owner, commentId, body);
    }
    const handle = await sent;
    // A box the person has left takes nothing back: the record waits in storage for the box on screen, or the next
    // one. Taken here, the text would reach only the draft, and the open box would save over it.
    if (!handle) {
      if (!mounted.current) return;
      // Nothing was queued (a toast said why): the text comes back.
      if (owner) takePendingPost(owner, commentId);
      restore(body);
      return;
    }
    void handle.settled.then((outcome) => {
      if (!owner) return;
      if (outcome.status === 'elsewhere') {
        judged.current?.add(commentId);
        setHandedOver((count) => count + 1);
        return;
      }
      if (!mounted.current && outcome.status !== 'applied') return;
      const pending = takePendingPost(owner, commentId);
      // Refused (lost access, archived) or given up: the engine rolled the comment back, so the text comes back.
      if (pending !== null && outcome.status !== 'applied') restore(pending);
    });
  }, [writable, mutate, issueId, owner, restore]);

  return (
    <div className="flex flex-col gap-8">
      <MarkdownEditor
        aria-label="Add a comment"
        placeholder={archived ? 'This project is archived.' : 'Add a comment…'}
        value={text}
        onChange={change}
        onSubmit={() => void post()}
        readOnly={!writable}
        mentionPeople={mentionPeople}
        previewToggle
        headingLevel={3}
      />
      <div className="flex items-center justify-end gap-12">
        {notice && (
          <p role="status" className="min-w-0 flex-1 text-small text-text-secondary">
            {notice}
          </p>
        )}
        <Button variant="primary" aria-disabled={!writable || empty} onClick={() => void post()}>
          Comment
        </Button>
      </div>
    </div>
  );
}
