'use client';

import { ISSUE_TITLE_MAX_LENGTH, titleSchema } from '@thrustq/shared';
import { useEffect, useRef, useState } from 'react';
import { HAND_OVER_EVENT } from '../lib/sync/upgrade';
import type { useNotReady } from '../lib/sync/use-not-ready';
import { toast } from '../lib/toast';
import { NotReadyLine } from './not-ready-line';

type Props = {
  title: string;
  placeholder: string;
  canEdit: boolean;
  /** Why the field can't take text yet, where sync decides that. */
  notReady?: ReturnType<typeof useNotReady>;
  /** The field's name ("Title"). */
  label?: string;
  /** What the server takes, and what to say about a longer text. */
  rule?: {
    schema: { safeParse: (text: string) => { success: true; data: string } | { success: false } };
    tooLong: string;
  };
  /** `over`: the title the person had in the field when they began, which this one replaces. */
  save: (title: string, over: string) => void;
};

const titleRule = {
  schema: titleSchema,
  tooLong: `Title can’t be longer than ${ISSUE_TITLE_MAX_LENGTH} characters.`,
};

/**
 * A title edited in place (components.md, `issue/title`; prototype default): `Enter` or leaving the field saves
 * (also when the page goes from under it), `Esc` restores the title and leaves the field, an empty title is not saved (the old one comes back). It is the
 * page's `h1`. A save works offline; while sync can't take a change the field is read-only.
 *
 * `Enter` and `Esc` leave the field for the heading around it, so focus is not dropped on the page (where the next `Tab`
 * would start at "Skip to content"). While the heading has focus the field is out of the tab order: `Tab` goes on to
 * what follows the title, not back into it.
 *
 * What others change while you type waits: the field shows the new title when you are not in it.
 */
export function EditableTitle({
  title,
  placeholder,
  canEdit,
  notReady,
  label = 'Title',
  rule = titleRule,
  save: send,
}: Props) {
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
    if (!editing || draft.trim() === entered.current.trim()) return;
    const parsed = rule.schema.safeParse(draft);
    if (!parsed.success) return;
    // Saved now: leaving the field must not send it again.
    const over = entered.current;
    entered.current = draft;
    if (parsed.data !== title) send(parsed.data, over);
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
    const parsed = rule.schema.safeParse(draft);
    // An empty title just goes back; a too long one says why it did, so typed text never vanishes unexplained.
    if (!parsed.success && draft.trim() !== '') toast(rule.tooLong);
    if (parsed.success && parsed.data !== title) send(parsed.data, entered.current);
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
        className="rounded-8 focus-visible:outline-1"
      >
        <textarea
          ref={field}
          aria-label={label}
          placeholder={placeholder}
          rows={1}
          value={draft}
          readOnly={!canEdit}
          tabIndex={resting ? -1 : undefined}
          onChange={(event) => {
            notReady?.typed();
            setDraft(event.currentTarget.value.replace(/\n/g, ' '));
          }}
          onFocus={() => {
            setEditing(true);
            notReady?.enter();
          }}
          onBlur={() => {
            setEditing(false);
            notReady?.leave();
            save();
          }}
          onPaste={notReady?.paste}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            notReady?.keyDown(event);
            if (event.key === 'Enter') {
              event.preventDefault();
              heading.current?.focus();
            } else if (event.key === 'Escape') {
              // The field handles its own `Esc` (the key order): back to the stored title, out of the field.
              discard.current = true;
              heading.current?.focus();
            }
          }}
          className="block w-full resize-none rounded-8 bg-transparent px-8 py-4 text-issue-title text-text-primary [field-sizing:content] placeholder:text-text-tertiary not-read-only:hover:inset-ring not-read-only:hover:inset-ring-border-default focus-visible:inset-ring-0 focus-visible:outline-1 focus-visible:outline-offset-0"
        />
      </h1>
      <NotReadyLine message={notReady?.message ?? null} below className="mt-4" />
    </div>
  );
}
