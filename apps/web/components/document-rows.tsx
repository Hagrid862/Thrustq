'use client';

import { IconCornerDownRight } from '@tabler/icons-react';
import Link from 'next/link';
import type { DocumentNode } from '../lib/document/documents';
import { useRelativeTime } from '../lib/issue/use-now';
import { routes } from '../lib/routes';
import { useCommentAuthor } from '../lib/store';
import { Avatar } from './avatar';
import { DocumentGlyph } from './document-glyph';
import { Icon } from './icon';

/** When a document was last changed, and whose picture says by whom. */
function Edited({ at, by }: { at: string; by: string | null }) {
  const editor = useCommentAuthor(by ?? '');
  const when = useRelativeTime(at);
  return (
    <span className="pointer-events-none absolute inset-y-0 right-16 flex items-center gap-8 text-small text-text-tertiary">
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

/** The first line of the text that says something, without its Markdown: headings, code and rules are passed over. */
export function excerpt(content: string): string {
  let code = false;
  for (const line of content.split('\n')) {
    if (line.trimStart().startsWith('```')) code = !code;
    else if (!code && !/^\s*(#{1,6}\s|\||[-*_]{3,}\s*$)/.test(line)) {
      const text = line
        .replace(/^\s*(>\s*|[-*+]\s+(\[[ xX]\]\s+)?|\d+[.)]\s+)/, '')
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/\*\*|__|~~|`|\*/g, '')
        .trim();
      if (text) return text.slice(0, 160);
    }
  }
  return '';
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
            // A step down is as wide as the corner mark and its gap.
            style={{ paddingLeft: `calc(var(--space-16) + var(--space-24) * ${Math.max(depth - 1, 0)})` }}
            className="flex min-h-row items-center gap-8 rounded-8 pr-128 text-body text-text-primary -outline-offset-2 transition-colors duration-(--motion-hover-out) ease-(--motion-hover-easing) hover:bg-surface-hover hover:duration-(--motion-hover-in) max-md:min-h-44"
          >
            {depth > 0 && <Icon as={IconCornerDownRight} className="shrink-0 text-text-tertiary" />}
            <DocumentGlyph document={document} />
            <span className="min-w-0 truncate max-md:flex-1 md:max-w-[60%] md:shrink-0">{document.title}</span>
            {/* A look at the text, for the eyes: the link is named by the title. */}
            <span aria-hidden className="min-w-0 flex-1 truncate text-small text-text-tertiary max-md:hidden">
              {excerpt(document.content)}
            </span>
            {depth > 0 && <span className="sr-only">, level {depth + 1}</span>}
          </Link>
          {/* Beside the link, not in it: the link is named by the title alone. A press goes through to the row. */}
          <Edited at={document.updated_at} by={document.updated_by} />
        </li>
      ))}
    </ul>
  );
}
