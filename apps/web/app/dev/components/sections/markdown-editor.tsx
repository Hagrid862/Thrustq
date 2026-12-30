'use client';

import { useState } from 'react';
import { Fold } from '../../../../components/appear';
import { Field } from '../../../../components/field';
import { MarkdownEditor } from '../../../../components/markdown-editor';
import { MentionMarkdown } from '../../../../components/mention-markdown';
import { Row, Specimen } from '../specimen';

/** The people the `@` picker offers in the specimen (#438). */
const people = [
  { id: '0198a2f6-0000-7000-8000-0000000000a1', name: 'Ana Kowalska', email: 'ana@example.com' },
  { id: '0198a2f6-0000-7000-8000-0000000000a2', name: 'Ben Lee', email: 'ben@example.com' },
  { id: '0198a2f6-0000-7000-8000-0000000000a3', name: 'Cal Ortiz', email: 'cal@example.com' },
];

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
        Try ⌘B / Ctrl B, ⌘I, ⌘E, ⌘] and ⌘[, Enter in a list, paste a URL over selected text, ⌘Z, Esc and ⌘Enter. In the
        comment, type @ for the people picker (↑ ↓, Enter, Esc).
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
          preview={MentionMarkdown}
          value={comment}
          onChange={setComment}
          onSubmit={() => setSent(`Comment sent: ${comment.length} characters`)}
          mentionPeople={people}
          placeholder="Add a comment…"
          className="min-w-0 flex-1"
        />
      </Row>
      <Row label="disabled">
        <Field label="Description, disabled" disabled className="min-w-0 flex-1">
          <MarkdownEditor value="Read only" onChange={() => {}} />
        </Field>
      </Row>
      <div role="status" className="-mt-4 text-small text-text-tertiary">
        <Fold className="pt-4">{sent}</Fold>
      </div>
    </Specimen>
  );
}
