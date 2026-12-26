'use client';

import { type ReactNode, useEffect, useState } from 'react';
import type { Token, TokenKind } from '../lib/markdown/highlight';

/** The longest block that is colored. A longer one is read as plain code anyway, and would cost the page elements. */
export const HIGHLIGHT_MAX_LENGTH = 50_000;

// Text tokens that pass 4.5:1 on the content panel and its tint in both themes (tokens/contrast.test.ts).
const colors: Record<TokenKind, string> = {
  comment: 'text-text-tertiary italic',
  string: 'text-danger-text',
  number: 'text-text-secondary',
  keyword: 'font-medium text-accent-text',
  added: 'text-accent-text',
  removed: 'text-danger-text',
};

type Highlight = typeof import('../lib/markdown/highlight').highlight;
let loaded: Highlight | undefined;

/**
 * A fenced block: scrolls sideways instead of breaking the column, and is focusable so keyboard users can scroll it.
 * With a language the highlighter knows, its text is colored once the highlighter has loaded; until then, and when it
 * can't load, it is the plain code `children` draw.
 */
export function CodeBlock({ code, language, children }: { code: string; language?: string; children: ReactNode }) {
  const wanted = language !== undefined && code.length <= HIGHLIGHT_MAX_LENGTH;
  const [highlight, setHighlight] = useState<Highlight | undefined>(() => loaded);

  useEffect(() => {
    if (!wanted || highlight) return;
    let gone = false;
    import('../lib/markdown/highlight').then(
      (module) => {
        loaded = module.highlight;
        if (!gone) setHighlight(() => module.highlight);
      },
      // Offline without the file: the code stays plain.
      () => {},
    );
    return () => {
      gone = true;
    };
  }, [wanted, highlight]);

  const tokens: Token[] | null = wanted && highlight ? highlight(code, language) : null;
  return (
    <pre
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be reachable by keyboard.
      tabIndex={0}
      translate="no"
      className="overflow-x-auto rounded-8 border border-transparent bg-surface-group-header px-12 py-8 font-mono text-small [&>code]:border-0 [&>code]:bg-transparent [&>code]:p-0"
    >
      {tokens ? (
        <code className={/^[\w+-]+$/.test(language ?? '') ? `font-mono text-small language-${language}` : undefined}>
          {tokens.map((token, index) =>
            token.kind ? (
              // biome-ignore lint/suspicious/noArrayIndexKey: the pieces of one text, redrawn together.
              <span key={index} className={colors[token.kind]}>
                {token.text}
              </span>
            ) : (
              token.text
            ),
          )}
        </code>
      ) : (
        children
      )}
    </pre>
  );
}
