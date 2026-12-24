// Issue keys in a text become links (#698): `WEB-42` of an issue the person's copy holds. A key nobody knows stays text,
// so nothing is said about an issue the person can't see. Keys in code and inside links are left as they are.

import type { LabelColor } from '@thrustq/shared';

/** A key on its own: upper case, not part of a longer word. Every repeat is bounded, so a scan is linear in the text. */
const keyPattern = /(?<![\w-])[A-Z]{2,5}-[1-9]\d{0,8}(?![\w-])/g;

/** How many different keys of one text are looked up, and how many links it gets. The rest stay text. */
export const MAX_ISSUE_KEYS = 200;
export const MAX_ISSUE_LINKS = 500;

/** The keys written in a text, once each. */
export function issueKeysIn(text: string): string[] {
  const keys = new Set<string>();
  for (const match of text.matchAll(keyPattern)) {
    keys.add(match[0]);
    if (keys.size === MAX_ISSUE_KEYS) break;
  }
  return [...keys];
}

/** What a link to an issue shows and where it goes. */
export type IssueRef = {
  status: string;
  /** The team's name and color for the status (#714). */
  statusName?: string;
  statusColor?: LabelColor | null;
  title: string;
  href: string;
};
export type IssueRefs = Readonly<Record<string, IssueRef>>;

type Element = {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  value?: string;
  children?: Element[];
};

/** Elements whose text is not prose: a key there is left alone. */
const literal = new Set(['a', 'code', 'pre', 'img']);

/** The rehype plugin: a text with known keys becomes text and links, each link marked with the issue's status. */
export function rehypeIssueRefs({ refs }: { refs: IssueRefs }) {
  return (tree: unknown) => {
    let left = Object.keys(refs).length > 0 ? MAX_ISSUE_LINKS : 0;
    const link = (value: string): Element[] | null => {
      const parts: Element[] = [];
      let from = 0;
      for (const match of value.matchAll(keyPattern)) {
        const ref = Object.hasOwn(refs, match[0]) ? refs[match[0]] : undefined;
        if (!ref) continue;
        if (left === 0) break;
        left--;
        if (match.index > from) parts.push({ type: 'text', value: value.slice(from, match.index) });
        parts.push({
          type: 'element',
          tagName: 'a',
          properties: {
            href: ref.href,
            title: ref.title,
            dataIssue: ref.status,
            dataStatusName: ref.statusName,
            dataStatusColor: ref.statusColor ?? undefined,
          },
          children: [{ type: 'text', value: match[0] }],
        });
        from = match.index + match[0].length;
      }
      if (parts.length === 0) return null;
      if (from < value.length) parts.push({ type: 'text', value: value.slice(from) });
      return parts;
    };
    const visit = (element: Element) => {
      if (!element.children || literal.has(element.tagName ?? '')) return;
      const children: Element[] = [];
      for (const child of element.children) {
        const parts = child.type === 'text' && left > 0 ? link(child.value ?? '') : null;
        if (parts) for (const part of parts) children.push(part);
        else {
          visit(child);
          children.push(child);
        }
      }
      element.children = children;
    };
    visit(tree as Element);
  };
}
