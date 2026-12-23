'use client';

import { ISSUE_TITLE_MAX_LENGTH, titleSchema } from '@thrustq/shared';
import { useEffect, useRef, useState } from 'react';
import { useIssueArchived, useIssueEditing } from '../lib/issue/use-archived';
import { HAND_OVER_EVENT } from '../lib/sync/upgrade';
import { useNotReady } from '../lib/sync/use-not-ready';
import { toast } from '../lib/toast';
import { NotReadyLine } from './not-ready-line';

type Props = { issueId: string; title: string };

/**
 * The issue title, edited in place (components.md, `issue/title`; prototype default): `Enter` or leaving the field saves
 * (also when the page goes from under it), `Esc` restores the title and leaves the field, an empty title is not saved (the old one comes back). It is the
 * page's `h1`. A save is `issue.set_title`, which works offline; while sync can't take a change the field is read-only.
 *
 * `Enter` and `Esc` leave the field for the heading around it, so focus is not dropped on the page (where the next `Tab`
 * would start at "Skip to content"). While the heading has focus the field is out of the tab order: `Tab` goes on to
 * what follows the title, not back into it.
 *
 * What others change while you type waits: the field shows the new title when you are not in it.
 */
export function IssueTitle({ issueId, title }: Props) {
  const { canEdit, mutate } = useIssueEditing(issueId);
  const notReady = useNotReady(useIssueArchived(issueId), 'Title');
  const [draft, setDraft] = useState(title);
  const [editing, setEditing] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  /** The heading has focus, after a key left the field. */
  const [resting, setResting] = useState(false);
  /** `Esc` was pressed: the blur it causes must not save the text it throws away. */
  const discard = useRef(false);

  /** The text the field had when the person entered it. */
  const entered = useRef(title);
  /** While an input method composes: the text as it was before, which is all that may be saved. */
  const beforeComposition = useRef<string | null>(null);

  // Not typing: follow the stored title (a pull, a rollback, someone else's rename).
  useEffect(() => {
    if (editing) return;
    setDraft(title);
    entered.current = title;
  }, [title, editing]);

  /** The newest state the hand-over reads: its listener outlives a render. */
  const live = useRef({ editing, draft, title });
  live.current = { editing, draft, title };

  const handOver = useRef(() => {});
  handOver.current = () => {
    const { editing, draft, title } = live.current;
    const typed = beforeComposition.current ?? draft;
    if (!editing || typed.trim() === entered.current.trim()) return;
    const parsed = titleSchema.safeParse(typed);
    if (!parsed.success) return;
    // Saved now: leaving the field must not send it again.
    entered.current = typed;
    if (parsed.data !== title) void mutate('issue.set_title', { issue_id: issueId, title: parsed.data });
  };

  // The title is saved before the page reloads for a newer build (#601), and when the field leaves the page while the
  // person is in it: going back in the browser removes it without a blur (#689).
  useEffect(() => {
    const run = () => handOver.current();
    window.addEventListener(HAND_OVER_EVENT, run);
    return () => {
      window.removeEventListener(HAND_OVER_EVENT, run);
      run();
    };
  }, []);

  const save = () => {
    if (discard.current) {
      discard.current = false;
      setDraft(title);
      return;
    }
    // Left as it was: there is nothing of the person's to save, and a newer name from a pull stays (#579). Spaces
    // around it don't count: the saved title drops them.
    if (draft.trim() === entered.current.trim()) {
      setDraft(title);
      return;
    }
    const parsed = titleSchema.safeParse(draft);
    // An empty title just goes back; a too long one says why it did, so typed text never vanishes unexplained.
    if (!parsed.success && draft.trim() !== '')
      toast(`Title can’t be longer than ${ISSUE_TITLE_MAX_LENGTH} characters.`);
    if (parsed.success && parsed.data !== title)
      void mutate('issue.set_title', { issue_id: issueId, title: parsed.data });
    // The stored title comes back through `title`; an empty or too long one is dropped here.
    setDraft(parsed.success ? parsed.data : title);
  };

  return (
    // Around the heading, so the line under it is not part of the page's `h1`.
    // The margin and the page's gap make room for that line: 4 px clear of the focus ring, then its 16 px.
    <div className="relative mb-4 max-md:mb-8">
      <h1
        ref={heading}
        tabIndex={-1}
        onFocus={(event) => setResting(event.target === event.currentTarget)}
        onBlur={(event) => {
          if (event.target === event.currentTarget) setResting(false);
        }}
        className="rounded-6"
      >
        <textarea
          ref={field}
          aria-label="Title"
          placeholder="Issue title"
          rows={1}
          value={draft}
          readOnly={!canEdit}
          tabIndex={resting ? -1 : undefined}
          onChange={(event) => {
            notReady.typed();
            setDraft(event.currentTarget.value.replace(/\n/g, ' '));
          }}
          onFocus={() => {
            setEditing(true);
            notReady.enter();
          }}
          onCompositionStart={(event) => {
            beforeComposition.current = event.currentTarget.value;
          }}
          onCompositionEnd={() => {
            beforeComposition.current = null;
          }}
          onBlur={() => {
            // Leaving the field ends a composition, with its text in the field.
            beforeComposition.current = null;
            setEditing(false);
            notReady.leave();
            save();
          }}
          onPaste={notReady.paste}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            notReady.keyDown(event);
            if (event.key === 'Enter') {
              event.preventDefault();
              heading.current?.focus();
            } else if (event.key === 'Escape') {
              // The field handles its own `Esc` (the key order): back to the stored title, out of the field.
              discard.current = true;
              heading.current?.focus();
            }
          }}
          className="block w-full resize-none rounded-6 bg-transparent px-8 py-4 text-issue-title text-text-primary [field-sizing:content] placeholder:text-text-tertiary hover:bg-surface-hover focus-visible:bg-transparent"
        />
      </h1>
      <NotReadyLine message={notReady.message} below className="mt-4" />
    </div>
  );
}
