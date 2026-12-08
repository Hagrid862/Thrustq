import type { Root, RootContent } from 'mdast';
import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { cx } from '../lib/cx';

/** The heading level a Markdown `#` becomes; deeper levels follow and stop at `h6`. */
export type MarkdownHeadingLevel = 2 | 3 | 4 | 5 | 6;

type Props = {
  /** The stored Markdown (ADR 0001 rule 8). Written by other people: never trusted. */
  children: string;
  /**
   * The page already has its `h1` (the issue title) and the section headings, so a `#` in a
   * description must not become a second `h1`. Default 3: under the `h2` of the description or comment region.
   */
  headingLevel?: MarkdownHeadingLevel;
  className?: string;
};

/**
 * Every element the renderer can output. Anything else is unwrapped to its text. `img` is in the
 * list only so the `img` component below can turn it into a link: no image is ever loaded.
 */
const allowedElements = [
  'p',
  'br',
  'strong',
  'em',
  'del',
  'a',
  'img',
  'code',
  'pre',
  'blockquote',
  'ul',
  'ol',
  'li',
  'input',
  'hr',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
];

const safeProtocol = /^(https?|mailto)$/i;

/**
 * Keeps `http:`, `https:`, `mailto:` and relative URLs; anything else (`javascript:`, `data:`,
 * `vbscript:`, `file:`…) becomes `''`, and a link without a URL renders as plain text. The parser has
 * already decoded entities and escapes, so `&#106;avascript:` arrives here as `javascript:`.
 */
export function safeUrl(url: string): string {
  const colon = url.indexOf(':');
  if (colon === -1) return url;
  // A colon after `/`, `?` or `#` is part of a relative URL's path, query or fragment.
  const firstDelimiter = url.search(/[/?#]/);
  if (firstDelimiter !== -1 && firstDelimiter < colon) return url;
  return safeProtocol.test(url.slice(0, colon)) ? url : '';
}

function isExternal(href: string) {
  return /^(https?:)?\/\//i.test(href);
}

/**
 * GFM footnotes are not supported (the native apps don't render them, and their fixed ids would clash
 * between comments on one page). This puts back the text the person wrote, `[^1]` and `[^1]: …`.
 */
function remarkFootnotesAsText() {
  return (tree: Root, file: { value: unknown }) => {
    const source = String(file.value);
    const asWritten = (node: RootContent, fallback: string) => {
      const start = node.position?.start.offset;
      const end = node.position?.end.offset;
      return start === undefined || end === undefined ? fallback : source.slice(start, end);
    };
    const walk = (parent: { children: RootContent[] }) => {
      parent.children.forEach((child, index) => {
        if (child.type === 'footnoteReference') {
          parent.children[index] = { type: 'text', value: asWritten(child, `[^${child.label ?? child.identifier}]`) };
        } else if (child.type === 'footnoteDefinition') {
          const value = asWritten(child, `[^${child.label ?? child.identifier}]:`);
          parent.children[index] = { type: 'paragraph', children: [{ type: 'text', value }] };
        } else if ('children' in child) {
          walk(child as { children: RootContent[] });
        }
      });
    };
    walk(tree);
  };
}

const remarkPlugins = [remarkGfm, remarkFootnotesAsText];

const headingStyles = [
  'text-section text-text-primary',
  'text-header-title text-text-primary',
  'text-header-title text-text-primary',
  'text-body-medium text-text-secondary',
  'text-body-medium text-text-secondary',
  'text-body-medium text-text-secondary',
] as const;

/** Props are picked one by one: nothing from the Markdown reaches the DOM unless it is named here. */
function Link({ href, title, children }: { href?: string; title?: string; children: ReactNode }) {
  if (!href) return <span>{children}</span>;
  const external = isExternal(href);
  return (
    <a
      href={href}
      title={title}
      target={external ? '_blank' : undefined}
      rel={external ? 'noopener noreferrer nofollow ugc' : undefined}
      className="text-accent-text underline decoration-1 underline-offset-2 hover:decoration-2"
    >
      {children}
    </a>
  );
}

const cellAlign = (style: ComponentPropsWithoutRef<'td'>['style']) =>
  style?.textAlign && { textAlign: style.textAlign };

const baseComponents: Components = {
  p: ({ children }) => <p>{children}</p>,
  strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
  em: ({ children }) => <em>{children}</em>,
  del: ({ children }) => <del>{children}</del>,
  br: () => <br />,
  hr: () => <hr className="border-border-default" />,
  a: ({ href, title, children }) => (
    <Link href={href} title={title}>
      {children}
    </Link>
  ),
  // Images are never loaded (no uploads in the MVP, and a remote image would tell its host who read the issue).
  img: ({ src, alt }) => {
    const label = alt || (typeof src === 'string' ? src : '');
    return <Link href={typeof src === 'string' ? src : undefined}>{label}</Link>;
  },
  code: ({ className, children }) => (
    <code
      className={cx(
        'rounded-4 border border-border-default bg-surface-raised px-4 font-mono text-small',
        // The `language-*` class from a fence, for a later highlighter. Nothing else from the input.
        /^language-[\w+-]+$/.test(className ?? '') && className,
      )}
    >
      {children}
    </code>
  ),
  // Scrolls sideways instead of breaking the column; focusable so keyboard users can scroll it.
  pre: ({ children }) => (
    <pre
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be reachable by keyboard.
      tabIndex={0}
      className="overflow-x-auto rounded-6 border border-border-default bg-surface-raised px-12 py-8 font-mono text-small [&>code]:border-0 [&>code]:bg-transparent [&>code]:p-0"
    >
      {children}
    </pre>
  ),
  blockquote: ({ children }) => (
    <blockquote className="flex flex-col gap-8 border-border-strong border-l-2 pl-12 text-text-secondary">
      {children}
    </blockquote>
  ),
  ul: ({ children, className }) => (
    <ul
      className={cx(
        'space-y-4 [&_ol]:mt-4 [&_ul]:mt-4',
        className === 'contains-task-list' ? 'list-none pl-4' : 'list-disc pl-24',
      )}
    >
      {children}
    </ul>
  ),
  ol: ({ children, start }) => (
    <ol start={start} className="list-decimal space-y-4 pl-24 [&_ol]:mt-4 [&_ul]:mt-4">
      {children}
    </ol>
  ),
  li: ({ children }) => <li className="pl-4">{children}</li>,
  // GFM task list items: read-only here, a checkbox you can't toggle.
  input: ({ type, checked }) =>
    type === 'checkbox' ? (
      <input type="checkbox" checked={Boolean(checked)} disabled className="mr-6 accent-accent-button" />
    ) : null,
  table: ({ children }) => (
    <div
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be reachable by keyboard.
      tabIndex={0}
      className="overflow-x-auto"
    >
      <table className="border-collapse">{children}</table>
    </div>
  ),
  thead: ({ children }) => <thead>{children}</thead>,
  tbody: ({ children }) => <tbody>{children}</tbody>,
  tr: ({ children }) => <tr>{children}</tr>,
  th: ({ children, style }) => (
    <th style={cellAlign(style) || undefined} className="border border-border-default px-8 py-4 text-left font-medium">
      {children}
    </th>
  ),
  td: ({ children, style }) => (
    <td style={cellAlign(style) || undefined} className="border border-border-default px-8 py-4">
      {children}
    </td>
  ),
};

type HeadingTag = 'h2' | 'h3' | 'h4' | 'h5' | 'h6';

/** One set of components per heading level, made once. */
const componentsByLevel = new Map<MarkdownHeadingLevel, Components>();

function componentsFor(level: MarkdownHeadingLevel): Components {
  let components = componentsByLevel.get(level);
  if (!components) {
    const heading =
      (depth: number) =>
      ({ children }: { children?: ReactNode }) => {
        const Tag = `h${Math.min(6, level + depth - 1)}` as HeadingTag;
        return <Tag className={headingStyles[depth - 1]}>{children}</Tag>;
      };
    components = {
      ...baseComponents,
      h1: heading(1),
      h2: heading(2),
      h3: heading(3),
      h4: heading(4),
      h5: heading(5),
      h6: heading(6),
    };
    componentsByLevel.set(level, components);
  }
  return components;
}

/**
 * Renders stored Markdown (issue descriptions and comments) in `type/reading`. A security boundary:
 * CommonMark + GFM (tables, strikethrough, task lists, autolinks) to React elements, never to an HTML
 * string. Raw HTML shows as the text that was typed, URLs pass `safeUrl`, only `allowedElements` render,
 * and each element gets only the props picked in its component. No hooks: works in server components.
 * `className` is for layout.
 */
export function Markdown({ children, headingLevel = 3, className }: Props) {
  return (
    <div className={cx('flex min-w-0 flex-col gap-12 break-words text-reading text-text-primary', className)}>
      <ReactMarkdown
        remarkPlugins={remarkPlugins}
        allowedElements={allowedElements}
        unwrapDisallowed
        urlTransform={safeUrl}
        components={componentsFor(headingLevel)}
      >
        {children}
      </ReactMarkdown>
    </div>
  );
}
