'use client';

import { useState } from 'react';
import { Field } from '../../../../components/field';
import { MarkdownEditor } from '../../../../components/markdown-editor';
import { Row, Specimen } from '../specimen';

const description = `The redirect after sign-in drops the query string.

## Steps

1. Open a shared link while signed out.
2. Sign in.

- [ ] Keep \`returnTo\`
- [ ] Add a test`;

export default function MarkdownEditorSection() {
  const [text, setText] = useState(description);
  const [comment, setComment] = useState('');
  const [empty, setEmpty] = useState('');
  const [sent, setSent] = useState<string | null>(null);

  return (
    <Specimen title="Markdown editor">
      <p className="text-small text-text-tertiary">
        Try ⌘B / Ctrl B, ⌘I, ⌘E, ⌘] and ⌘[, Enter in a list, paste a URL over selected text, ⌘Z, Esc and ⌘Enter.
      </p>
      <Row label="description">
        <Field label="Description" className="min-w-0 flex-1">
          <MarkdownEditor
            value={text}
            onChange={setText}
            onSubmit={() => setSent('Description saved')}
            placeholder="Add a description…"
          />
        </Field>
      </Row>
      <Row label="empty">
        <Field label="Description, empty" className="min-w-0 flex-1">
          <MarkdownEditor value={empty} onChange={setEmpty} placeholder="Add a description…" />
        </Field>
      </Row>
      <Row label="comment">
        <MarkdownEditor
          aria-label="Add a comment"
          previewToggle
          value={comment}
          onChange={setComment}
          onSubmit={() => setSent(`Comment sent: ${comment.length} characters`)}
          placeholder="Add a comment…"
          className="min-w-0 flex-1"
        />
      </Row>
      <Row label="disabled">
        <Field label="Description, disabled" disabled className="min-w-0 flex-1">
          <MarkdownEditor value="Read only" onChange={() => {}} />
        </Field>
      </Row>
      <p role="status" className="text-small text-text-tertiary">
        {sent}
      </p>
    </Specimen>
  );
}
