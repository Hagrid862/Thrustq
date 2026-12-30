import Link from 'next/link';
import type { DocumentNode } from '../lib/document/documents';
import { routes } from '../lib/routes';
import { useStorePartial } from '../lib/store';
import { useArrivals } from '../lib/writing-motion';
import { DocumentGlyph } from './document-glyph';

/**
 * A tree of documents (#710) as links, one level of indent for each step down: the next glyph stands under the title
 * above it. `--rows-inset` is where the first level starts, so the glyphs line up with what is around the list.
 */
export function DocumentRows({
  workspace,
  nodes,
  label,
}: {
  workspace: string;
  nodes: readonly DocumentNode[];
  label: string;
}) {
  const arrival = useArrivals(useStorePartial() ? null : nodes.map((node) => node.document.id));
  return (
    <ul aria-label={label} className="m-0 flex list-none flex-col p-0">
      {nodes.map(({ document, depth }) => (
        <li key={document.id} className={arrival(document.id)}>
          <Link
            href={routes.document(workspace, document.id)}
            style={{ paddingLeft: `calc(var(--rows-inset, var(--space-8)) + ${depth} * var(--space-24))` }}
            className="flex min-h-row items-center gap-2 rounded-lg pr-4 text-body text-text-primary -outline-offset-2 motion-state hover:bg-surface-hover max-md:min-h-11"
          >
            <DocumentGlyph document={document} />
            <span className="min-w-0 flex-1 truncate">{document.title}</span>
            {depth > 0 && <span className="sr-only">, level {depth + 1}</span>}
          </Link>
        </li>
      ))}
    </ul>
  );
}
