'use client';

import { IconPaperclip } from '@tabler/icons-react';
import { bodySchema, MARKDOWN_MAX_LENGTH } from '@thrustq/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type CommentSubject, commentEntity, createComment } from '../lib/comment/subject';
import { useCommentEditing, useSubjectCommentIds } from '../lib/comment/use-subject';
import { useFindIssues } from '../lib/editor/issue-options';
import {
  addPendingPost,
  announceReturnedText,
  clearCommentDraft,
  followOtherTabs,
  pendingPosts,
  readCommentDraft,
  takePendingPost,
  threadsWithText,
  writeCommentDraft,
} from '../lib/issue/comment-drafts';
import { useIssueMutation } from '../lib/issue/use-issue-mutation';
import { uuid7 } from '../lib/local-db/uuid7';
import { useStore, useStorePartial } from '../lib/store';
import { useSyncEngine, useSyncIdentity } from '../lib/sync/provider';
import { useNotReady } from '../lib/sync/use-not-ready';
import { toast } from '../lib/toast';
import { Button } from './button';
import { IconButton } from './icon-button';
import { useParseAhead } from './markdown';
import { MarkdownEditor, type MarkdownEditorFiles } from './markdown-editor';
import { MentionMarkdown } from './mention-markdown';
import { NotReadyLine } from './not-ready-line';

const NOT_POSTED = 'Your comment wasn’t posted. The text is still here.';

type Props = {
  /** What the comment is on: an issue, or a document (#710). One of the two. */
  issueId?: string;
  documentId?: string;
  /** The project is archived: the server would refuse every comment, so the box says so and stays closed. */
  archived?: boolean;
  /** The box replies in the thread this comment starts (#695), with a draft of its own. */
  parentId?: string;
  /** The box is asked for: it takes focus, with `quote` added under what is typed. A new `at` asks again. */
  request?: { at: number; quote?: string } | null;
  /** Closes the box, throwing its text away. */
  onCancel?: () => void;
};

/**
 * The comment box (components.md `issue/composer`, F13): "Add a comment…" and a primary "Comment" button, disabled while
 * the text is empty. `⌘Enter` posts. The comment is in the thread before the server answers and, offline, waits in the
 * queue (`comment.create`). The text is kept in a draft per person and issue, so a reload, or a post the server refused
 * (lost access, archived), doesn't lose it: a refused text comes back into the box, with a notice. Boxes of the issue
 * open in other tabs show the same draft. The reply box of a thread (#695) is the same box with `parentId`.
 */
export function CommentComposer({
  issueId: ofIssue,
  documentId,
  archived = false,
  parentId,
  request,
  onCancel,
}: Props) {
  const kind: CommentSubject['kind'] = documentId ? 'document' : 'issue';
  /** The key of the drafts and waiting posts, and what the comments are listed under. */
  const issueId = (documentId ?? ofIssue) as string;
  const identity = useSyncIdentity();
  const engine = useSyncEngine();
  const { canEdit, mutate } = useIssueMutation();
  const { attach, mentionPeople } = useCommentEditing({ kind, id: issueId });
  const findIssues = useFindIssues();
  const files = useRef<MarkdownEditorFiles>(null);
  /** A comment sent now would leave the file that is on its way behind. */
  const uploading = useRef(false);
  const owner = useMemo(
    () =>
      identity
        ? {
            userId: identity.userId,
            workspaceId: identity.workspaceId,
            issueId,
            ...(parentId !== undefined && { threadId: parentId }),
          }
        : null,
    [identity, issueId, parentId],
  );
  const reply = parentId !== undefined;
  const field = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(() => (owner ? readCommentDraft(owner) : ''));
  useParseAhead(text);
  const [notice, setNotice] = useState<string | null>(null);
  const textRef = useRef(text);
  /** Counts the comments other tabs posted while this box was open, so that their records are judged too. */
  const [postedElsewhere, setPostedElsewhere] = useState(0);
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

  const asked = useRef<number | null>(null);
  useEffect(() => {
    if (!request || asked.current === request.at) return;
    asked.current = request.at;
    const { quote } = request;
    if (quote) {
      const current = textRef.current;
      const quoted = current === '' ? quote : `${current.replace(/\n*$/, '')}\n\n${quote}`;
      textRef.current = quoted;
      setText(quoted);
      if (owner) writeCommentDraft(owner, quoted);
    }
    // Once the quote is in the field, so that the caret is after it.
    queueMicrotask(() => {
      const element = field.current;
      element?.focus();
      element?.setSelectionRange(element.value.length, element.value.length);
    });
  }, [request, owner]);

  const cancel = () => {
    textRef.current = '';
    if (owner) clearCommentDraft(owner);
    onCancel?.();
  };

  const writable = canEdit && !archived;
  const notReady = useNotReady(archived, 'Comment');
  const empty = text.trim() === '';

  /**
   * A refused text goes back into the box, ahead of what was typed since, and stays a draft (F13). Only for a box that
   * is on screen: the boxes of other tabs follow the draft.
   */
  const restore = useCallback(
    (body: string) => {
      const current = textRef.current;
      const restored = current === '' ? body : `${body}\n\n${current}`;
      textRef.current = restored;
      setText(restored);
      setNotice(NOT_POSTED);
      if (!owner) return;
      writeCommentDraft(owner, restored);
      announceReturnedText(owner);
    },
    [owner],
  );

  useEffect(() => {
    if (!owner) return;
    return followOtherTabs(owner, {
      draft: (draft) => {
        if (draft === textRef.current) return;
        textRef.current = draft;
        setText(draft);
        setNotice(null);
      },
      posted: () => setPostedElsewhere((count) => count + 1),
      returned: () => setNotice(NOT_POSTED),
    });
  }, [owner]);

  // A posted comment leaves a record until it is accepted: once confirmed it is dropped; once it is gone from the
  // thread without being confirmed, the server refused it, and the text comes back. Every open box judges every record
  // of the issue, whichever tab or page posted it, since that one may be gone by now. The first takes the text. (A
  // comment the person deleted on another device while no box was open looks refused too, and its text comes back:
  // rare, and the person can clear it.)
  const store = useStore();
  const ids = useSubjectCommentIds({ kind, id: issueId });
  const partial = useStorePartial();
  // biome-ignore lint/correctness/useExhaustiveDependencies: `postedElsewhere` says that there are new records.
  useEffect(() => {
    if (!owner) return;
    const stops: (() => void)[] = [];
    // A thread with no first comment and no replies left (#695) is drawn nowhere, its reply box included: the issue's
    // own box takes what that one kept. While the comments are still being read, no thread is known to be gone.
    const gone =
      reply || partial
        ? []
        : threadsWithText(owner).filter(
            (threadId) =>
              !ids.some((id) => id === threadId || store.visible[commentEntity(kind)].get(id)?.parent_id === threadId),
          );
    for (const box of [owner, ...gone.map((threadId) => ({ ...owner, threadId }))]) {
      for (const [commentId] of pendingPosts(box)) {
        if (store.confirmed[commentEntity(kind)].has(commentId)) takePendingPost(box, commentId);
        // Not in the thread may only mean this tab has not read it: another tab's comment waits in the shared queue
        // (#579), and may be refused later, so it is watched. Without an engine the queue can't be asked, so the
        // record waits.
        else if (engine && !ids.includes(commentId)) {
          stops.push(
            engine.watchComment(commentId, (hold) => {
              if (hold === 'queued') return;
              const body = takePendingPost(box, commentId);
              if (hold === 'gone' && body !== null) restore(body);
            }),
          );
        }
      }
    }
    for (const threadId of gone) {
      if (!engine) break;
      const box = { ...owner, threadId };
      stops.push(
        // Its first comment may be one that still waits to be sent, in another tab.
        engine.watchComment(threadId, (hold) => {
          const draft = hold === 'gone' ? readCommentDraft(box) : '';
          if (draft === '') return;
          clearCommentDraft(box);
          restore(draft);
        }),
      );
    }
    return () => {
      for (const stop of stops) stop();
    };
  }, [owner, kind, reply, partial, ids, store, restore, engine, postedElsewhere]);

  const post = useCallback(async () => {
    const body = textRef.current;
    if (!writable || body.trim() === '') return;
    if (uploading.current) {
      toast('Wait for the file to finish attaching.');
      return;
    }
    if (!bodySchema.safeParse(body).success) {
      toast(`A comment can’t be longer than ${MARKDOWN_MAX_LENGTH.toLocaleString('en-US')} characters.`);
      return;
    }
    const commentId = uuid7();
    const sent = createComment(mutate, { kind, id: issueId }, { id: commentId, body, parentId });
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
    // one. Taken here, the text would reach only the draft, and a box opened since would save over it.
    if (!handle) {
      if (!mounted.current) return;
      // Nothing was queued (a toast said why): the text comes back.
      if (owner) takePendingPost(owner, commentId);
      restore(body);
      return;
    }
    void handle.settled.then((outcome) => {
      // Another tab got the answer: the record is judged by what the queue says, as any other.
      if (!owner || outcome.status === 'elsewhere') return;
      if (!mounted.current && outcome.status !== 'applied') return;
      const pending = takePendingPost(owner, commentId);
      // Refused (lost access, archived) or given up: the engine rolled the comment back, so the text comes back.
      if (pending !== null && outcome.status !== 'applied') restore(pending);
    });
  }, [writable, mutate, kind, issueId, parentId, owner, restore]);

  return (
    <MarkdownEditor
      ref={field}
      aria-label={reply ? 'Reply' : 'Add a comment'}
      placeholder={archived ? 'This project is archived.' : reply ? 'Reply…' : 'Add a comment…'}
      value={text}
      onChange={(value) => {
        notReady.typed();
        change(value);
      }}
      onSubmit={() => void post()}
      readOnly={!writable}
      onFocus={notReady.enter}
      onBlur={notReady.leave}
      onKeyDown={notReady.keyDown}
      onPaste={notReady.paste}
      mentionPeople={mentionPeople}
      findIssues={findIssues}
      preview={MentionMarkdown}
      headingLevel={3}
      attach={attach}
      filesRef={files}
      onUploadingChange={(next) => {
        uploading.current = next;
      }}
      hideModeSwitch={notReady.message !== null}
      footer={
        <>
          {/* Two lines on a narrow screen: the negative margin keeps the row as tall as its button, so nothing moves. */}
          <NotReadyLine message={notReady.message} className="-my-2 min-w-0 flex-1" />
          {notice && !notReady.message && (
            <p role="status" className="min-w-0 flex-1 text-small text-text-secondary">
              {notice}
            </p>
          )}
          {attach && writable && (
            <IconButton
              size="small"
              icon={IconPaperclip}
              label="Attach a file"
              onClick={() => files.current?.choose()}
            />
          )}
          {onCancel && (
            <Button variant="text" size="small" onClick={cancel}>
              Cancel
            </Button>
          )}
          <Button
            variant={reply ? 'secondary' : 'primary'}
            size="small"
            aria-disabled={!writable || empty}
            onClick={() => void post()}
          >
            {reply ? 'Reply' : 'Comment'}
          </Button>
        </>
      }
    />
  );
}
