'use client';

import Link from 'next/link';
import type { DocumentNode } from '../lib/document/documents';
import { useRelativeTime } from '../lib/issue/use-now';
import { routes } from '../lib/routes';
import { useCommentAuthor } from '../lib/store';
import { Avatar } from './avatar';
import { DocumentGlyph } from './document-glyph';

/** When a document was last changed, and whose picture says by whom. */
function Edited({ at, by }: { at: string; by: string | null }) {
  const editor = useCommentAuthor(by ?? '');
  const when = useRelativeTime(at);
  return (
    <span className="pointer-events-none absolute inset-y-0 right-12 flex items-center gap-8 text-small text-text-tertiary">
      <span className="sr-only">Edited </span>
      {when}
      {editor && by && (
        <>
          <span className="sr-only"> by </span>
          <Avatar name={editor.name} userId={by} size={18} />
        </>
      )}
    </span>
  );
}

/** A tree of documents (#710) as links, one level of indent for each step down. */
export function DocumentRows({
  workspace,
  nodes,
  label,
}: {
  workspace: string;
  nodes: readonly DocumentNode[];
  label: string;
}) {
  return (
    <ul aria-label={label} className="m-0 flex list-none flex-col p-0">
      {nodes.map(({ document, depth }) => (
        <li key={document.id} className="relative">
          <Link
            href={routes.document(workspace, document.id)}
            style={{ paddingLeft: `calc(var(--space-16) * ${depth + 1})` }}
            className="flex min-h-row items-center gap-8 rounded-8 pr-128 text-body text-text-primary -outline-offset-2 hover:bg-surface-hover max-md:min-h-44"
          >
            <DocumentGlyph document={document} />
            <span className="min-w-0 flex-1 truncate">{document.title}</span>
            {depth > 0 && <span className="sr-only">, level {depth + 1}</span>}
          </Link>
          {/* Beside the link, not in it: the link is named by the title alone. A press goes through to the row. */}
          <Edited at={document.updated_at} by={document.updated_by} />
        </li>
      ))}
    </ul>
  );
}
