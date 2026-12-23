'use client';

import { useIssueRefs, useMentionNames } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { Markdown } from './markdown';

type Props = Omit<React.ComponentProps<typeof Markdown>, 'mentions' | 'issues'>;

/**
 * `Markdown` with what the person's copy knows about the text: the current names of the people it mentions (P9) and the
 * issues it names by key (#698). For descriptions, comments and the editor's preview. Outside a `StoreProvider` it shows
 * "Unknown person" for each mention, and keys as text.
 */
export function MentionMarkdown({ children, ...props }: Props) {
  const userId = useSyncIdentity()?.userId;
  return (
    <Markdown {...props} mentions={useMentionNames(children)} issues={useIssueRefs(children, userId)}>
      {children}
    </Markdown>
  );
}
