'use client';

/** What a project's overview and an initiative's page share to send an online change (#696, #709). */

import { IconFileText, IconPencil } from '@tabler/icons-react';
import { MARKDOWN_MAX_LENGTH } from '@thrustq/shared';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { toast } from '../lib/toast';
import { Button } from './button';
import { EmptyBody } from './empty-state';
import { LazyMarkdown } from './lazy-markdown';
import { MarkdownEditor } from './markdown-editor';
import { sectionHeading } from './section-heading';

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
          footer={
            <>
              {unavailable && <p className="mr-auto text-small text-text-tertiary">{unavailable}</p>}
              <Button size="small" variant="text" onClick={close}>
                Cancel
              </Button>
              <Button size="small" aria-disabled={saving || unavailable ? true : undefined} onClick={() => void save()}>
                Save description
              </Button>
            </>
          }
        />
        {overwrites && (
          <p role="status" className="text-small text-text-secondary">
            The description changed while you were editing. Saving replaces the new text.
          </p>
        )}
      </>
    );
  } else if (shown.trim() === '') {
    body = <EmptyBody compact icon={IconFileText} sentence="No description yet" hint="Say what it is for." />;
  } else {
    body = <LazyMarkdown>{shown}</LazyMarkdown>;
  }

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-8">
      <div className="flex min-h-button items-center justify-between gap-12">
        <h2 id={headingId} className={sectionHeading}>
          Description
        </h2>
        {!readOnly && draft === null && (
          <Button
            ref={editButton}
            size="small"
            icon={IconPencil}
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
      {body}
    </section>
  );
}
