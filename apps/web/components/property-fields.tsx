'use client';

/** The controls of a properties page (a project's overview, an initiative) that send an online change (#696, #709). */

import { dateSchema, MARKDOWN_MAX_LENGTH } from '@thrustq/shared';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { cx } from '../lib/cx';
import { dayLabel } from '../lib/project/format';
import { toast } from '../lib/toast';
import { useFadeBack } from '../lib/writing-motion';
import { Button } from './button';
import { Field } from './field';
import { LazyMarkdown } from './lazy-markdown';
import { MarkdownEditor } from './markdown-editor';
import { TextInput } from './text-input';

/**
 * The value a control shows: what the person chose until the pull brings the row (the mutation is online, so the row
 * doesn't change before that), and what the row says when it changes or the server refuses.
 */
export function useSent<T>(stored: T, send: (value: T) => Promise<boolean>): [T, (value: T) => void] {
  const [sent, setSent] = useState<{ value: T; replaces: T } | null>(null);
  // The row moved on (our change or another's): it is the truth again, also if it later returns to the old value.
  if (sent && stored !== sent.replaces) setSent(null);
  const shown = sent && stored === sent.replaces ? sent.value : stored;
  const change = (value: T) => {
    if (value === shown) return;
    setSent({ value, replaces: stored });
    void send(value).then((taken) => {
      if (!taken) setSent(null);
    });
  };
  return [shown, change];
}

/**
 * A date property, the browser's date input. A browser fires a change for every digit typed into the day, the
 * month or the year, so what is typed is sent only when the field is left or Enter is pressed: half a date is never
 * saved. A date picked without the keyboard is sent at once. Only a whole date is sent, and clearing it sends `null`.
 */
export function DateField({
  label,
  value,
  disabled,
  save,
}: {
  label: string;
  value: string | null;
  disabled: boolean;
  save: (value: string | null) => Promise<boolean>;
}) {
  // Compared with the date last sent, not with the row's, which doesn't change until the pull brings it.
  const [sent, send] = useSent(value, save);
  const [typed, setTyped] = useState<string | null>(null);
  const typing = useRef(false);

  const commit = (text: string) => {
    const whole = text === '' || (Number(text.slice(0, 4)) >= 1000 && dateSchema.safeParse(text).success);
    if (!whole) return;
    setTyped(null);
    send(text || null);
  };

  return (
    <Field label={label} hint={dayLabel(value) ?? undefined}>
      <TextInput
        type="date"
        value={typed ?? sent ?? ''}
        disabled={disabled}
        onPointerDown={() => {
          typing.current = false;
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') typing.current = true;
          else if (typed !== null) commit(typed);
        }}
        onChange={(event) => {
          setTyped(event.target.value);
          if (!typing.current) commit(event.target.value);
        }}
        onBlur={() => {
          typing.current = false;
          if (typed === null) return;
          // Half a date is dropped: the field shows the date it has again.
          setTyped(null);
          commit(typed);
        }}
      />
    </Field>
  );
}

type DescriptionProps = {
  /** The description of the row. */
  stored: string;
  readOnly: boolean;
  /** Why nothing can be sent now; `undefined` while it can. */
  unavailable: string | undefined;
  /** Sends the new text and says when the server didn't take it; answers whether it did. */
  save: (text: string) => Promise<boolean>;
  headingId: string;
  placeholder: string;
};

const focusOnMount = (field: HTMLTextAreaElement | null) => field?.focus();

/** A description: read as Markdown, edited behind "Edit" and saved with "Save". */
export function DescriptionSection({
  stored,
  readOnly,
  unavailable,
  save: send,
  headingId,
  placeholder,
}: DescriptionProps) {
  const [draft, setDraft] = useState<string | null>(null);
  /** The description when Edit was clicked: the text the editor started with, and the row's. */
  const [base, setBase] = useState({ text: '', stored: '' });
  const [saving, setSaving] = useState(false);
  /** The text just saved, until the pull brings it. */
  const [saved, setSaved] = useState<{ text: string; replaces: string } | null>(null);
  if (saved && stored !== saved.replaces) setSaved(null);
  const shown = saved && stored === saved.replaces ? saved.text : stored;
  // The text and its editor take each other's place with a fade; a description nobody has opened is simply there.
  const swap = useFadeBack(draft !== null);
  const editButton = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);
  // "Save" and "Cancel" go away with the editor: focus goes back to "Edit" once it is drawn again.
  useEffect(() => {
    if (draft !== null || !returnFocus.current) return;
    returnFocus.current = false;
    // Not taken from a field the person moved to while the save was on its way.
    const active = document.activeElement;
    if (!active || active === document.body) editButton.current?.focus();
  }, [draft]);
  const close = () => {
    returnFocus.current = true;
    setDraft(null);
  };

  const save = async () => {
    if (draft === null || saving || unavailable) return;
    // Nothing was changed here: sending it would put back the old text over what someone else wrote meanwhile.
    if (draft === base.text) {
      close();
      return;
    }
    if (draft.length > MARKDOWN_MAX_LENGTH) {
      toast('This description is too long.');
      return;
    }
    setSaving(true);
    const taken = await send(draft);
    setSaving(false);
    if (!taken) return;
    setSaved({ text: draft, replaces: stored });
    close();
  };

  // The row changed under the editor, and not to what the editor started with.
  const overwrites = stored !== base.stored && stored !== base.text;

  let body: ReactNode;
  if (draft !== null) {
    body = (
      <>
        <MarkdownEditor
          // "Edit" goes away when it is pressed, so the field takes the focus: typing would else be lost, or fire
          // the page's keyboard shortcuts.
          ref={focusOnMount}
          aria-label="Description"
          placeholder={placeholder}
          value={draft}
          onChange={setDraft}
          onSubmit={() => void save()}
        />
        {overwrites && (
          <p role="status" className="text-small text-text-secondary">
            The description changed while you were editing. Saving replaces the new text.
          </p>
        )}
        <div className="flex items-center gap-2">
          <Button size="small" aria-disabled={saving || unavailable ? true : undefined} onClick={() => void save()}>
            Save description
          </Button>
          <Button size="small" variant="text" onClick={close}>
            Cancel
          </Button>
          {unavailable && <p className="text-small text-text-tertiary">{unavailable}</p>}
        </div>
      </>
    );
  } else if (shown.trim() === '') {
    body = <p className="text-body text-text-tertiary">No description.</p>;
  } else {
    body = <LazyMarkdown>{shown}</LazyMarkdown>;
  }

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <h2 id={headingId} className="text-section text-text-primary">
          Description
        </h2>
        {!readOnly && draft === null && (
          <Button
            ref={editButton}
            size="small"
            aria-label="Edit description"
            onClick={() => {
              setBase({ text: shown, stored });
              setDraft(shown);
            }}
          >
            Edit
          </Button>
        )}
      </div>
      <div key={draft === null ? 'read' : 'edit'} className={cx('flex flex-col gap-2', swap)}>
        {body}
      </div>
    </section>
  );
}
