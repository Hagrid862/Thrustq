'use client';

/** The controls of a properties page (a project's overview, an initiative) that send an online change (#696, #709). */

import { ColorDot } from '@lurtia/lurt';
import { IconPencil } from '@tabler/icons-react';
import {
  type LabelColor,
  labelColorSchema,
  MARKDOWN_MAX_LENGTH,
  type ProjectIcon,
  projectIconSchema,
} from '@thrustq/shared';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { cx } from '../lib/cx';
import { toast } from '../lib/toast';
import { useFadeBack } from '../lib/writing-motion';
import { Button } from './button';
import { DateInput, fromDay, toDay } from './date-input';
import { DropdownSelect, NONE } from './dropdown-select';
import { Field } from './field';
import { Icon } from './icon';
import { LazyMarkdown } from './lazy-markdown';
import { MarkdownEditor } from './markdown-editor';
import { projectIcons } from './project-icon';
import { SectionHeading } from './section-heading';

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

type FieldProps<T> = { value: T; disabled: boolean };

/** The icon of a project or an initiative; "Default" sends `null`. */
export function IconSelect({
  value,
  disabled,
  onChange,
}: FieldProps<string | null> & { onChange: (icon: ProjectIcon | null) => void }) {
  return (
    <Field label="Icon">
      <DropdownSelect
        value={value ?? NONE}
        disabled={disabled}
        onValueChange={(next) => onChange(next === NONE ? null : (next as ProjectIcon))}
        options={[
          { value: NONE, label: 'Default' },
          ...projectIconSchema.options.map((icon) => ({
            value: icon,
            label: projectIcons[icon].name,
            leading: <Icon as={projectIcons[icon].icon} />,
          })),
        ]}
      />
    </Field>
  );
}

/** The color of its icon; "Default" sends `null`. */
export function ColorSelect({
  value,
  disabled,
  onChange,
}: FieldProps<string | null> & { onChange: (color: LabelColor | null) => void }) {
  return (
    <Field label="Color">
      <DropdownSelect
        value={value ?? NONE}
        disabled={disabled}
        onValueChange={(next) => onChange(next === NONE ? null : (next as LabelColor))}
        options={[
          { value: NONE, label: 'Default' },
          ...labelColorSchema.options.map((color) => ({
            value: color,
            label: `${color.charAt(0).toUpperCase()}${color.slice(1)}`,
            leading: <ColorDot color={`var(--label-${color})`} />,
          })),
        ]}
      />
    </Field>
  );
}

/**
 * A date property, typed or picked from a calendar. It is sent when it is picked, or when what was typed is left or
 * confirmed: half a date is never saved, and text that is no date gives way to the saved one, with a word about it.
 */
export function DateField({
  label,
  value,
  disabled,
  save,
}: FieldProps<string | null> & { label: string; save: (value: string | null) => Promise<boolean> }) {
  const [sent, send] = useSent(value, save);
  const input = useRef<HTMLInputElement>(null);
  const name = label.toLowerCase();
  return (
    <Field label={label}>
      <DateInput
        ref={input}
        disabled={disabled}
        value={toDay(sent)}
        onValueChange={(date) => {
          // `null` comes for an emptied field, and also for text that is no date: that one clears nothing.
          if (!date) {
            if (!input.current?.value.trim()) send(null);
            // With no date saved the field keeps the text and marks it itself.
            else if (sent) toast(`Type the ${name} like "March 31, 2027".`);
          } else if (date.getFullYear() < 1000) toast(`Enter a full year for the ${name}.`);
          else send(fromDay(date));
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
      <SectionHeading id={headingId} title="Description">
        {!readOnly && draft === null && (
          <Button
            ref={editButton}
            size="small"
            variant="text"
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
      </SectionHeading>
      <div key={draft === null ? 'read' : 'edit'} className={cx('flex flex-col gap-2', swap)}>
        {body}
      </div>
    </section>
  );
}
