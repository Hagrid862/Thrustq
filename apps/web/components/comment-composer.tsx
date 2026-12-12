'use client';

import { bodySchema, MARKDOWN_MAX_LENGTH } from '@thrustq/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { clearCommentDraft, readCommentDraft, writeCommentDraft } from '../lib/issue/comment-drafts';
import { useIssueMutation } from '../lib/issue/use-issue-mutation';
import { uuid7 } from '../lib/local-db/uuid7';
import { useSyncIdentity } from '../lib/sync/provider';
import { toast } from '../lib/toast';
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
  const { canEdit, mutate } = useIssueMutation();
  const owner = useMemo(
    () => (identity ? { userId: identity.userId, workspaceId: identity.workspaceId, issueId } : null),
    [identity, issueId],
  );
  const [text, setText] = useState(() => (owner ? readCommentDraft(owner) : ''));
  const [notice, setNotice] = useState<string | null>(null);
  const textRef = useRef(text);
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

  const post = useCallback(async () => {
    const body = textRef.current;
    if (!writable || body.trim() === '') return;
    if (!bodySchema.safeParse(body).success) {
      toast(`A comment can’t be longer than ${MARKDOWN_MAX_LENGTH.toLocaleString('en-US')} characters.`);
      return;
    }
    const handle = await mutate('comment.create', { id: uuid7(), issue_id: issueId, body });
    // Nothing was queued (a toast said why): the text stays in the box.
    if (!handle) return;
    textRef.current = '';
    setText('');
    setNotice(null);
    if (owner) clearCommentDraft(owner);
    void handle.settled.then((outcome) => {
      if (outcome.status !== 'rejected' && outcome.status !== 'dropped') return;
      // The server refused it and the engine rolled the comment back: the text goes back into the box, ahead of what
      // was typed since, and stays a draft (F13, "lost access while writing").
      const current = mounted.current ? textRef.current : owner ? readCommentDraft(owner) : '';
      const restored = current === '' ? body : `${body}\n\n${current}`;
      if (owner) writeCommentDraft(owner, restored);
      if (!mounted.current) return;
      textRef.current = restored;
      setText(restored);
      setNotice('Your comment wasn’t posted. The text is still here.');
    });
  }, [writable, mutate, issueId, owner]);

  return (
    <div className="flex flex-col gap-8">
      <MarkdownEditor
        aria-label="Add a comment"
        placeholder={archived ? 'This project is archived.' : 'Add a comment…'}
        value={text}
        onChange={change}
        onSubmit={() => void post()}
        readOnly={!writable}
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
