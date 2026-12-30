'use client';

import { useRouter } from 'next/navigation';
import { useMemo } from 'react';
import type { CommandSource } from '../lib/command-menu/commands';
import { searchDocuments } from '../lib/document/documents';
import { routes } from '../lib/routes';
import { Query, useStore } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { useRegisterCommands } from './command-menu-provider';
import { DocumentGlyph } from './document-glyph';

/** How many documents the menu lists under the issues. */
const LIMIT = 8;

/** Finds documents (#710) by title and text in `⌘K`, over the local copy. Renders nothing. */
export function DocumentJumpCommands({ workspace }: { workspace: string }) {
  const router = useRouter();
  const store = useStore();
  const userId = useSyncIdentity()?.userId;
  const source = useMemo<CommandSource | null>(() => {
    if (!userId) return null;
    return {
      id: 'document-jump',
      commands: [],
      search: (text) =>
        searchDocuments(new Query(store), userId, text, LIMIT).map(({ document, place, titleRanges, match }) => ({
          id: `document:${document.id}`,
          title: document.title,
          titleRanges,
          description: match ? match.snippet : place,
          descriptionRanges: match?.ranges,
          group: 'documents',
          leading: <DocumentGlyph document={document} />,
          run: (context) => {
            context.close();
            router.push(routes.document(workspace, document.id));
          },
        })),
    };
  }, [store, userId, workspace, router]);
  useRegisterCommands(source);
  return null;
}
