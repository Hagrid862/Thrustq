'use client';

import { useSyncExternalStore } from 'react';

/** The address of a comment within its issue's page (#695): `…/issue/WEB-12#comment-<id>`. */
export const commentElementId = (commentId: string) => `comment-${commentId}`;

export const commentHash = (commentId: string) => `#${commentElementId(commentId)}`;

/** The comment the address names, or `null`. */
export function commentInHash(hash: string): string | null {
  return /^#comment-([0-9a-f-]{36})$/i.exec(hash)?.[1] ?? null;
}

const follow = (changed: () => void) => {
  window.addEventListener('hashchange', changed);
  window.addEventListener('popstate', changed);
  return () => {
    window.removeEventListener('hashchange', changed);
    window.removeEventListener('popstate', changed);
  };
};

/** The comment the page's address points at. */
export function useCommentAnchor(): string | null {
  return useSyncExternalStore(
    follow,
    () => commentInHash(window.location.hash),
    () => null,
  );
}

/**
 * `body` as a quote to reply under. A mention becomes plain text, so quoting a comment doesn't tell the people it names
 * again.
 */
export function quoteOf(body: string): string {
  const plain = body.replace(/\[(@(?:\\.|[^\]\\])*)\]\(mention:[^)]*\)/g, '$1').trim();
  return `${plain
    .split('\n')
    .map((line) => (line === '' ? '>' : `> ${line}`))
    .join('\n')}\n\n`;
}
