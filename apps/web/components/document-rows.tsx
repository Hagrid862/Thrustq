import { IconFileText } from '@tabler/icons-react';
import Link from 'next/link';
import type { DocumentNode } from '../lib/document/documents';
import { routes } from '../lib/routes';
import { Icon } from './icon';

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
        <li key={document.id}>
          <Link
            href={routes.document(workspace, document.id)}
            style={{ paddingLeft: `calc(var(--space-8) + ${depth} * var(--space-16))` }}
            className="flex min-h-row items-center gap-8 rounded-6 pr-8 text-body text-text-primary -outline-offset-2 hover:bg-surface-hover max-md:min-h-44"
          >
            <Icon as={IconFileText} className="shrink-0 text-text-tertiary" />
            <span className="min-w-0 flex-1 truncate">{document.title}</span>
            {depth > 0 && <span className="sr-only">, level {depth + 1}</span>}
          </Link>
        </li>
      ))}
    </ul>
  );
}
