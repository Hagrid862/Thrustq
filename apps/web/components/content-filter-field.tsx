'use client';

import { ISSUE_FILTER_CONTENT_MAX_LENGTH } from '@thrustq/shared';
import { useState } from 'react';
import { TextInput } from './text-input';

/**
 * Where the person types what the content filter looks for (#775): `Enter` adds the text to the values above it, and
 * unchecking one there takes it out.
 */
export function ContentFilterField({
  onAdd,
  onType,
}: {
  onAdd: (text: string) => void;
  /** What the field holds, for a popover that takes it when it closes. */
  onType?: (text: string) => void;
}) {
  const [text, setText] = useState('');
  const type = (next: string) => {
    setText(next);
    onType?.(next);
  };
  return (
    <form
      className="px-2 pt-0.5"
      onSubmit={(event) => {
        event.preventDefault();
        // The dialog of filter groups is a form too.
        event.stopPropagation();
        const wanted = text.trim();
        if (wanted === '') return;
        onAdd(wanted);
        type('');
      }}
    >
      <TextInput
        aria-label="Title or description contains"
        placeholder="Contains…"
        maxLength={ISSUE_FILTER_CONTENT_MAX_LENGTH}
        value={text}
        onChange={(event) => type(event.currentTarget.value)}
        enterKeyHint="done"
        className="w-full max-md:h-11"
      />
    </form>
  );
}
