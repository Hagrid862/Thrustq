'use client';

import { useMentionNames } from '../lib/store';
import { Markdown } from './markdown';

type Props = Omit<React.ComponentProps<typeof Markdown>, 'mentions'>;

/**
 * `Markdown` with the current names of the people it mentions (P9), read from the person's copy. For descriptions,
 * comments and the editor's preview. Outside a `StoreProvider` it shows "Unknown person" for each mention.
 */
export function MentionMarkdown({ children, ...props }: Props) {
  return (
    <Markdown {...props} mentions={useMentionNames(children)}>
      {children}
    </Markdown>
  );
}
