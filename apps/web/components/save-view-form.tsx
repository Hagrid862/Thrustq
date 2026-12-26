'use client';

import { type FormEvent, useRef, useState } from 'react';
import { coarsePointer } from '../lib/coarse-pointer';
import { viewNameMessage } from '../lib/saved-views/model';
import { Button } from './button';
import { Field } from './field';
import { TextInput } from './text-input';

type Props = {
  /** Saves the view under this name (trimmed by the caller). Runs once the name is valid. */
  onSubmit: (name: string) => void | PromiseLike<void>;
  /** Cancel: the popover or dialog closes. */
  onCancel: () => void;
  /** The primary button, "Save view" by default. */
  submitLabel?: string;
  /** The name the field starts with, for a rename. */
  initialName?: string;
  placeholder?: string;
  /** Why a name is refused: the saved view's rules and words by default. */
  validate?: (name: string) => string | undefined;
  /** The form is not available now (sync stopped): the button is `aria-disabled` and nothing is sent. */
  disabled?: boolean;
};

/**
 * The name form of a saved view (F19 step 1, prototypes.md "Filters and saved views"): one field, the name, then
 * Cancel and Save view. Used in the filter bar's popover and in the "Save as new view" dialog. `Enter` sends it, an
 * empty or too long name is refused when it is sent, in the field, and focus stays there. Works offline: the view is
 * made in the local copy and syncs later.
 */
export function SaveViewForm({
  onSubmit,
  onCancel,
  submitLabel = 'Save view',
  disabled = false,
  initialName = '',
  placeholder = 'Urgent bugs',
  validate = viewNameMessage,
}: Props) {
  const [name, setName] = useState(initialName);
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  // The state updates after the render; the ref stops a second submit in the same tick.
  const sending = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || sending.current) return;
    const message = validate(name);
    if (message) {
      setError(message);
      input.current?.focus();
      return;
    }
    sending.current = true;
    setPending(true);
    try {
      await onSubmit(name.trim());
    } finally {
      sending.current = false;
      setPending(false);
    }
  }

  return (
    <form noValidate onSubmit={submit} aria-busy={pending} className="flex flex-col gap-12">
      <Field label="Name" error={error}>
        <TextInput
          ref={input}
          name="name"
          autoComplete="off"
          placeholder={placeholder}
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            setError(undefined);
          }}
          readOnly={pending}
          autoFocus={!coarsePointer()}
        />
      </Field>
      <div className="flex justify-end gap-8">
        <Button variant="secondary" onClick={onCancel} disabled={pending}>
          Cancel
        </Button>
        <Button variant="primary" type="submit" aria-disabled={disabled || undefined}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
