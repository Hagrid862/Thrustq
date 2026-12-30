'use client';

import { EditableTitle as LurtEditableTitle } from '@lurtia/lurt';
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
  notReady: ReturnType<typeof useNotReady>;
  /** `over`: the title the person had in the field when they began, which this one replaces. */
  save: (title: string, over: string) => void;
};

/**
 * A title edited in place (components.md, `issue/title`): Lurt's `EditableTitle`, the page's `h1`. `Enter` or leaving
 * the field saves (also when the page goes from under it), `Esc` restores the title, either key leaves the focus on the
 * heading, and an empty title is not saved. A save works offline; while sync can't take a change the field is read-only.
 *
 * What others change while you type waits: the field shows the new title when you are not in it.
 */
export function EditableTitle({ title, placeholder, canEdit, notReady, save: send }: Props) {
  /** What the field holds under the person's typing: the stored title, or the one they began with. */
  const [shown, setShown] = useState(title);
  const [editing, setEditing] = useState(false);
  /** The text the field had when the person entered it. */
  const entered = useRef(title);
  /** The person's own text, until it is saved or thrown away. */
  const typed = useRef<string | null>(null);

  // Not typing: follow the stored title (a pull, a rollback, someone else's rename).
  useEffect(() => {
    if (editing) return;
    setShown(title);
    entered.current = title;
  }, [title, editing]);

  /** The newest state the hand-over reads: its listener outlives a render. */
  const live = useRef({ editing, title });
  live.current = { editing, title };

  const handOver = useRef(() => {});
  handOver.current = () => {
    const { editing, title } = live.current;
    const draft = typed.current;
    if (!editing || draft === null || draft.trim() === entered.current.trim()) return;
    const parsed = titleSchema.safeParse(draft);
    if (!parsed.success) return;
    // Saved now: leaving the field must not send it again.
    const over = entered.current;
    entered.current = draft;
    if (parsed.data !== title) send(parsed.data, over);
  };

  // The title is saved before the page reloads for a newer build (#601). A field that leaves the page while the person
  // is in it saves by itself (#689).
  useEffect(() => {
    const run = () => handOver.current();
    window.addEventListener(HAND_OVER_EVENT, run);
    return () => window.removeEventListener(HAND_OVER_EVENT, run);
  }, []);

  /** A changed, not empty title the person is done with. */
  const save = (next: string) => {
    // Only what was typed in the field: nothing that something else put there. Nor what the hand-over sent already.
    if (!live.current.editing || next === entered.current.trim()) return;
    const parsed = titleSchema.safeParse(next);
    // A too long title says why it goes back, so typed text never vanishes unexplained.
    if (!parsed.success) {
      toast(`Title can’t be longer than ${ISSUE_TITLE_MAX_LENGTH} characters.`);
      return;
    }
    if (parsed.data !== live.current.title) send(parsed.data, entered.current);
    setShown(parsed.data);
  };

  return (
    // Around the heading, so the line under it is not part of the page's `h1`.
    // The margin and the page's gap make room for that line: 4 px clear of the focus ring, then its 16 px.
    <div className="relative mb-1 max-md:mb-2">
      <LurtEditableTitle
        placeholder={placeholder}
        value={shown}
        readOnly={!canEdit}
        onValueChange={save}
        onChange={(event) => {
          notReady.typed();
          typed.current = event.currentTarget.value.replace(/[\r\n]+/g, ' ');
        }}
        onFocus={() => {
          setEditing(true);
          notReady.enter();
        }}
        onBlur={() => {
          // The library's field saves nothing once it is read-only; the save still says why it can't (an archive that
          // came while the person typed).
          const draft = typed.current?.trim();
          if (!canEdit && draft) save(draft);
          setEditing(false);
          notReady.leave();
          typed.current = null;
        }}
        onPaste={notReady.paste}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          notReady.keyDown(event);
          if (event.key !== 'Escape') return;
          typed.current = null;
          if (canEdit) return;
          // The library's field ignores `Esc` once it is read-only, so the app leaves it: what was typed is thrown
          // away, not sent on the way out.
          event.preventDefault();
          event.stopPropagation();
          event.currentTarget.closest('h1')?.focus();
        }}
        // The app's own size for a page's title, over the library's.
        // Pulled out by the field's own inset, so the text lines up with what is under it.
        className="-mx-2 w-auto! text-issue-title! text-text-primary"
      />
      <NotReadyLine message={notReady.message} below className="mt-1" />
    </div>
  );
}
