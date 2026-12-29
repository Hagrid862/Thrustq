'use client';

import type { LabelColor } from '@thrustq/shared';
import { isAttachmentPath, isMentionUserId, MENTION_SCHEME, parseMentions } from '@thrustq/shared';
import type { Root } from 'mdast';
import Link from 'next/link';
import {
  type ComponentPropsWithoutRef,
  createContext,
  type ReactNode,
  startTransition,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import ReactMarkdown, { type Components, type UrlTransform } from 'react-markdown';
import type { Processor } from 'unified';
import { cx } from '../lib/cx';
import { type IssueRefs, rehypeIssueRefs } from '../lib/markdown/issue-refs';
import { treeCost } from '../lib/markdown/parse';
import { setTask } from '../lib/markdown/tasks';
import {
  DRAW_BUDGET,
  parseAhead,
  parseLater,
  SYNC_LENGTH,
  startParser,
  type Tree,
  treeNow,
} from '../lib/markdown/trees';
import { checkboxClass } from './checkbox';
import { CodeBlock } from './code-block';
import { StatusIcon, statusNames } from './status-icon';

/** The heading level a Markdown `#` becomes; deeper levels follow and stop at `h6`. */
export type MarkdownHeadingLevel = 2 | 3 | 4 | 5 | 6;

/** The current names of the people a text mentions, by user id (lower case). `useMentionNames` makes it. */
export type MentionNames = Readonly<Record<string, string>>;

/** What a mention of someone the person's copy doesn't know shows: no name, and not the one the writer typed. */
export const UNKNOWN_PERSON = 'Unknown person';

type Props = {
  /** The stored Markdown (ADR 0001 rule 8). Written by other people: never trusted. */
  children: string;
  /**
   * Who the mentions of the text are (P9: `[@Name](mention:<user id>)`). A mention shows `@` and the person's name here,
   * never the name stored in the text; an id that is not here shows "Unknown person".
   */
  mentions?: MentionNames;
  /** The issues the text names by key (#698): each such key is a link, with the issue's status and title. */
  issues?: IssueRefs;
  /**
   * The boxes of task lists can be ticked (#698): called with the whole text, that one box changed. Without it they
   * are read-only.
   */
  onToggleTask?: (markdown: string) => void;
  /**
   * The page already has its `h1` (the issue title) and the section headings, so a `#` in a
   * description must not become a second `h1`. Default 3: under the `h2` of the description or comment region.
   */
  headingLevel?: MarkdownHeadingLevel;
  className?: string;
};

/**
 * Every element the renderer can output. Anything else is unwrapped to its text. Of images only an attachment of this
 * instance is loaded (#701); the `img` component below turns any other into a link.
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
  'details',
  'summary',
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

/**
 * The URL filter of the renderer: `safeUrl`, and also the target of a mention, `mention:<user id>`, for a link and for
 * nothing else (an image's `src` never is one). Anything after `mention:` that is not a user id is dropped, like any
 * other scheme.
 */
const markdownUrl: UrlTransform = (url, key, node) =>
  key === 'href' &&
  node.tagName === 'a' &&
  url.startsWith(MENTION_SCHEME) &&
  isMentionUserId(url.slice(MENTION_SCHEME.length))
    ? url
    : safeUrl(url);

/** The user id of a mention link, in lower case, or `null` for any other link. */
function mentionIdOf(href: string | undefined): string | null {
  if (!href?.startsWith(MENTION_SCHEME)) return null;
  const id = href.slice(MENTION_SCHEME.length);
  return isMentionUserId(id) ? id.toLowerCase() : null;
}

function isExternal(href: string) {
  return /^(https?:)?\/\//i.test(href);
}

type ElementLike = {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  value?: string;
  children?: ElementLike[];
};

/**
 * P9: a mention is `[@Name](mention:<user id>)` and shows the person's current name. This puts `@Name` (from `names`,
 * else "Unknown person") in as the whole text of each link to a person, whatever the writer typed, so a stale or a
 * hostile name is never shown. It works on the elements made from the text, not on the Markdown: a link written inline
 * and one by reference are alike here, and the person named is the one the link goes to.
 *
 * A chip says the person was told, so only an id that `parseMentions` finds in the text gets one (the server tells
 * those). Any other way of writing the link shows the name as plain text.
 */
function rehypeMentions({ names }: { names: MentionNames }) {
  return (tree: unknown, file: { value: unknown }) => {
    const told = new Set(parseMentions(String(file.value)));
    const name = (element: ElementLike) => {
      const href = element.tagName === 'a' ? element.properties?.href : undefined;
      const id = typeof href === 'string' ? mentionIdOf(href) : null;
      if (id === null) {
        element.children?.forEach(name);
        return;
      }
      element.children = [{ type: 'text', value: `@${names[id] ?? UNKNOWN_PERSON}` }];
      // A link with no target is shown as its text.
      if (!told.has(id)) element.properties = { ...element.properties, href: '' };
    };
    name(tree as ElementLike);
  };
}

/** Marks the images that stand inside a link, which can't be a link of their own. */
function rehypeLinkedImages() {
  return (tree: unknown) => {
    const visit = (element: ElementLike, linked: boolean) => {
      if (element.tagName === 'img' && linked) element.properties = { ...element.properties, dataLinked: true };
      for (const child of element.children ?? []) visit(child, linked || element.tagName === 'a');
    };
    visit(tree as ElementLike, false);
  };
}

/** How much of a task's text names its box. */
const TASK_LABEL_MAX = 200;

/**
 * Gives each task's box what `prepare` found about its item: where the box is in the text, and the item's own text as
 * its name. Each text is read for the nearest item only, so this is one pass.
 */
function rehypeTasks() {
  return (tree: unknown) => {
    const visit = (element: ElementLike, task: { input?: ElementLike; text: string } | null) => {
      if (element.tagName === 'input' && task) task.input ??= element;
      if (element.type === 'text' && task && task.text.length < TASK_LABEL_MAX) task.text += element.value ?? '';
      const offset = element.tagName === 'li' ? element.properties?.dataTask : undefined;
      // A nested list is not part of the item's name.
      const inner =
        typeof offset === 'number'
          ? { text: '' as string, input: undefined as ElementLike | undefined }
          : element.tagName === 'ul' || element.tagName === 'ol'
            ? null
            : task;
      for (const child of element.children ?? []) visit(child, inner);
      if (typeof offset !== 'number' || !inner?.input) return;
      const label = inner.text.replace(/\s+/g, ' ').trim().slice(0, TASK_LABEL_MAX);
      inner.input.properties = { ...inner.input.properties, dataTask: offset, ariaLabel: label || 'Task' };
    };
    visit(tree as ElementLike, null);
  };
}

/** In place of the parser: the text is parsed already (`trees.ts`). */
function remarkGivenTree(this: Processor, { tree }: { tree: Root }) {
  this.parser = () => tree;
}

const noNames: MentionNames = {};
const noRefs: IssueRefs = {};

const headingStyles = [
  'text-section text-text-primary',
  'text-header-title text-text-primary',
  'text-header-title text-text-primary',
  'text-body-medium text-text-secondary',
  'text-body-medium text-text-secondary',
  'text-body-medium text-text-secondary',
] as const;

/** Props are picked one by one: nothing from the Markdown reaches the DOM unless it is named here. */
function TextLink({ href, title, children }: { href?: string; title?: string; children: ReactNode }) {
  if (!href) return <span>{children}</span>;
  const external = isExternal(href);
  return (
    <a
      href={href}
      title={title}
      // A file that was attached is saved, not opened in place of the app (#701).
      download={isAttachmentPath(href) ? true : undefined}
      target={external ? '_blank' : undefined}
      rel={external ? 'noopener noreferrer nofollow ugc' : undefined}
      className="text-accent-text underline decoration-1 underline-offset-2 hover:decoration-2"
    >
      {children}
    </a>
  );
}

/** Lines between the rows only, and no edge at the sides, so a table lines up with the text around it. */
const cellClass = 'border-b border-border-default px-3 py-2 align-top first:pl-1 last:pr-1';

/** A tile; what is filled inside it takes the page's surface, and a section inside a section the tile's colour again. */
const sectionClass = cx(
  'rounded-xl bg-row forced-colors:border [interpolate-size:allow-keywords] [--md-fill:var(--color-surface-panel)]',
  '[details_&]:bg-surface-panel [details_&]:[--md-fill:var(--color-row)]',
  '[&>summary~*]:mx-4 [&>summary~*]:mt-3 [&>summary~*:last-child]:mb-4',
  '[&::details-content]:block [&::details-content]:h-0 [&::details-content]:overflow-clip [&::details-content]:opacity-0',
  '[&::details-content]:transition-[height,opacity,content-visibility] [&::details-content]:transition-discrete [&::details-content]:duration-(--lurt-duration-base)',
  '[&[open]::details-content]:h-auto [&[open]::details-content]:opacity-100',
);

/** With the chevron, drawn by CSS: it points at the title, and down once open. */
const summaryClass = cx(
  'flex min-h-11 cursor-pointer list-none items-start gap-3 rounded-xl py-2.5 pr-4 pl-5 font-medium motion-state hover:bg-row-hover focus-visible:-outline-offset-2 [&::-webkit-details-marker]:hidden',
  'before:mt-2 before:size-1.5 before:shrink-0 before:-rotate-45 before:border-text-secondary before:border-r-2 before:border-b-2 before:transition-transform before:duration-(--lurt-duration-base)',
  '[details[open]>&]:before:rotate-45',
);

/** A box of a task and the check over it once it is ticked, drawn by CSS: a text stays made of HTML elements only. */
const markClass = cx(
  'relative mr-2 inline-grid size-4 align-[-3px]',
  'after:pointer-events-none after:absolute after:top-[3px] after:left-[5.5px] after:h-2 after:w-[5px] after:rotate-45 after:border-on-accent after:border-r-2 after:border-b-2 after:opacity-0 after:transition-opacity',
  'has-checked:after:opacity-100 has-disabled:after:border-text-secondary',
);

const cellAlign = (style: ComponentPropsWithoutRef<'td'>['style']) =>
  style?.textAlign && { textAlign: style.textAlign };

/**
 * The link of a mention is not a link: it shows the person's name, as a chip of text, and goes nowhere (a mention never navigates).
 * `rehypeMentions` has already put the name in as the text of the link, so what the writer typed is not shown.
 */
function Anchor({ href, title, children }: { href?: string; title?: string; children?: ReactNode }) {
  if (mentionIdOf(href) !== null) {
    // A chip (P9): `@Name` on `surface/selected` in `accent/text` (9.15 / 4.84), as the "New" chip. Not focusable: it goes
    // nowhere. Its accessible name is its text, "@Ada Lovelace" (or "@Unknown person").
    return (
      <span className="rounded-xs bg-surface-selected px-1 py-px font-medium text-accent-text [box-decoration-break:clone]">
        {children}
      </span>
    );
  }
  return (
    <TextLink href={href} title={title}>
      {children}
    </TextLink>
  );
}

/** A key of an issue the person's copy holds (#698): its status and key, the title on hover. Opens within the app. */
function IssueLink({
  href,
  title,
  status,
  statusName,
  statusColor,
  children,
}: {
  href: string;
  title?: string;
  status: string;
  statusName?: string;
  statusColor?: LabelColor;
  children?: ReactNode;
}) {
  return (
    <Link
      href={href}
      title={title}
      className="whitespace-nowrap rounded-xs bg-(--md-fill) px-1 py-px font-medium text-accent-text motion-state hover:bg-row-hover hover:underline"
    >
      {Object.hasOwn(statusNames, status) && (
        <StatusIcon
          status={status as keyof typeof statusNames}
          name={statusName}
          color={statusColor}
          className="mr-1 inline-block align-[-2px]"
        />
      )}
      {children}
    </Link>
  );
}

/** The text on screen and how a box in it is ticked; `toggle` says whether it was. Without it boxes are read-only. */
const Tasks = createContext<{ markdown: string; toggle?: (offset: number, checked: boolean) => boolean }>({
  markdown: '',
});

function TaskBox({ checked, offset, label }: { checked: boolean; offset?: number; label?: string }) {
  const { markdown, toggle } = useContext(Tasks);
  /** What the person ticked, until the text that says so is on screen: a long one takes a moment. */
  const [ticked, setTicked] = useState<{ on: string; checked: boolean } | null>(null);
  if (ticked && ticked.on !== markdown) setTicked(null);
  const able = toggle !== undefined && offset !== undefined;
  return (
    <span className={markClass}>
      <input
        type="checkbox"
        checked={ticked?.on === markdown ? ticked.checked : checked}
        disabled={!able}
        aria-label={label}
        onChange={(event) => {
          const next = event.target.checked;
          if (able && toggle(offset, next)) setTicked({ on: markdown, checked: next });
        }}
        // A box that can't be ticked still says whether the task is done: it keeps its edge, also on a panel.
        className={cx(checkboxClass, 'm-0 disabled:border-line-input!')}
      />
    </span>
  );
}

const baseComponents: Components = {
  a: ({ href, title, children, node }) => {
    const status = node?.properties.dataIssue;
    return typeof status === 'string' && href ? (
      <IssueLink
        href={href}
        title={title}
        status={status}
        statusName={node?.properties.dataStatusName as string | undefined}
        statusColor={node?.properties.dataStatusColor as LabelColor | undefined}
      >
        {children}
      </IssueLink>
    ) : (
      <Anchor href={href} title={title}>
        {children}
      </Anchor>
    );
  },
  p: ({ children }) => <p>{children}</p>,
  strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
  em: ({ children }) => <em>{children}</em>,
  del: ({ children }) => <del>{children}</del>,
  br: () => <br />,
  hr: () => <hr className="border-border-default" />,
  // Only an attached image is loaded, from this origin, with the person's access checked (#701). A remote image would
  // tell its host who read the issue, so any other is a link.
  img: ({ src, alt, node }) => {
    const url = typeof src === 'string' ? src : undefined;
    if (url === undefined || !isAttachmentPath(url)) return <TextLink href={url}>{alt || (url ?? '')}</TextLink>;
    const image = (
      // Not draggable: a drag of a picture of the page counts as a file, and dropping it would attach it again.
      // biome-ignore lint/performance/noImgElement: a file of this instance, which needs the session of the request.
      <img
        src={url}
        alt={alt ?? ''}
        loading="lazy"
        draggable={false}
        className="inline-block h-auto max-h-120 max-w-full rounded-lg"
      />
    );
    if (node?.properties.dataLinked) return image;
    return (
      <a href={url} target="_blank" rel="noopener" draggable={false} className="w-fit max-w-full self-start">
        {image}
      </a>
    );
  },
  code: ({ className, children }) => (
    <code
      className={cx(
        'rounded-xs bg-(--md-fill) px-1 py-px font-mono text-small forced-colors:border [box-decoration-break:clone]',
        // The `language-*` class from a fence, which the highlighter reads. Nothing else from the input.
        /^language-[\w+-]+$/.test(className ?? '') && className,
      )}
    >
      {children}
    </code>
  ),
  pre: ({ children, node }) => {
    const code = node?.children[0];
    const classes = code?.type === 'element' ? code.properties.className : undefined;
    const language = Array.isArray(classes) ? String(classes[0] ?? '').replace(/^language-/, '') : '';
    const text = code?.type === 'element' && code.children[0]?.type === 'text' ? code.children[0].value : '';
    return (
      <CodeBlock code={text} language={language || undefined}>
        {children}
      </CodeBlock>
    );
  },
  // A section is the browser's own, so the page search of the browser finds and opens it. It looks and moves like Lurt's
  // collapsible tile; where the browser can't ease the height of `::details-content`, it opens at once.
  details: ({ children }) => <details className={sectionClass}>{children}</details>,
  // The blocks of a section have the gap of the text between them, under its title.
  summary: ({ children }) => (
    <summary className={summaryClass}>
      <span className="min-w-0 flex-1">{children}</span>
    </summary>
  ),
  // The bar of a quote is round at its ends.
  blockquote: ({ children }) => (
    <blockquote className="relative flex flex-col gap-2 pl-4 text-text-secondary before:absolute before:inset-y-0 before:left-0 before:w-1 before:rounded-full before:bg-border-strong forced-colors:before:border-l-4">
      {children}
    </blockquote>
  ),
  ul: ({ children, className }) => (
    <ul
      className={cx(
        'space-y-1 [&_ol]:mt-1 [&_ul]:mt-1',
        className === 'contains-task-list' ? 'list-none pl-1' : 'list-disc pl-6',
      )}
    >
      {children}
    </ul>
  ),
  ol: ({ children, start }) => (
    <ol start={start} className="list-decimal space-y-1 pl-6 [&_ol]:mt-1 [&_ul]:mt-1">
      {children}
    </ol>
  ),
  li: ({ children }) => <li className="pl-1">{children}</li>,
  // GFM task list items: read-only unless the text is given a way to change them (`onToggleTask`).
  input: ({ type, checked, node }) =>
    type === 'checkbox' ? (
      <TaskBox
        checked={Boolean(checked)}
        offset={node?.properties.dataTask as number | undefined}
        label={node?.properties.ariaLabel as string | undefined}
      />
    ) : null,
  table: ({ children }) => (
    <div
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be reachable by keyboard.
      tabIndex={0}
      className="overflow-x-auto"
    >
      <table className="border-collapse [&_tbody_tr:last-child_td]:border-b-0">{children}</table>
    </div>
  ),
  thead: ({ children }) => <thead>{children}</thead>,
  tbody: ({ children }) => <tbody>{children}</tbody>,
  tr: ({ children }) => <tr>{children}</tr>,
  th: ({ children, style }) => (
    <th style={cellAlign(style) || undefined} className={cx(cellClass, 'text-left font-semibold')}>
      {children}
    </th>
  ),
  td: ({ children, style }) => (
    <td style={cellAlign(style) || undefined} className={cellClass}>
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

/** How long a text may take to arrive formatted before it is shown as typed for the time being. */
export const PENDING_HIDDEN_MS = 300;
/** How long after the last keystroke a long text being written is parsed, ahead of being shown. */
const AHEAD_MS = 300;

/**
 * Parses a long text while it is still being written, so it is formatted in the first draw once it is saved. For the
 * hosts of the editor; `null` while there is nothing being written.
 */
export function useParseAhead(markdown: string | null) {
  useEffect(() => {
    if (markdown === null || markdown.length <= SYNC_LENGTH) return;
    let cancel = () => {};
    const timer = setTimeout(() => {
      cancel = parseAhead(markdown);
    }, AHEAD_MS);
    return () => {
      clearTimeout(timer);
      cancel();
    };
  }, [markdown]);
}

/**
 * Renders stored Markdown (issue descriptions and comments) in `type/reading`. A security boundary:
 * CommonMark + GFM (tables, strikethrough, task lists, autolinks) to React elements, never to an HTML
 * string. Raw HTML shows as the text that was typed, URLs pass `safeUrl`, only `allowedElements` render,
 * and each element gets only the props picked in its component.
 * Past GFM it has collapsible sections (`+++`, `lib/markdown/collapsible.ts`). Code in a known language is colored,
 * issue keys the copy knows are links, and with `onToggleTask` task boxes can be ticked (#698).
 * A mention link (P9) shows the current name from `mentions`, as text, and goes nowhere. `className` is for layout.
 *
 * A text the page can parse without a delay is formatted in the first draw (`lib/markdown/trees.ts`). Another comes
 * from a worker: until then the text formatted before stays, or else the new one takes its place unseen. A text that
 * takes long shows as typed and is formatted when it is ready.
 */
export function Markdown({ children, mentions, issues = noRefs, onToggleTask, headingLevel = 3, className }: Props) {
  const names = mentions ?? noNames;
  const [answered, setAnswered] = useState<{ markdown: string; tree: Tree }>();
  /** The last draw, with the names it had: it stays on screen while the next text is parsed. */
  const [drawn, setDrawn] = useState<{ markdown: string; tree: Tree; names: MentionNames; issues: IssueRefs }>();
  const tree =
    answered?.markdown === children ? answered.tree : drawn?.markdown === children ? drawn.tree : treeNow(children);
  const pending = tree === undefined;
  if (!pending && (drawn?.markdown !== children || drawn.names !== names || drawn.issues !== issues)) {
    setDrawn({ markdown: children, tree, names, issues });
  }
  /** The text that has been pending for long. */
  const [late, setLate] = useState<string>();

  useEffect(startParser, []);
  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(() => setLate(children), PENDING_HIDDEN_MS);
    const cancel = parseLater(children, (next) => {
      clearTimeout(timer);
      const show = () => setAnswered({ markdown: children, tree: next });
      // A large tree in a transition, so React draws it in slices and the page stays usable.
      if (treeCost(next) > DRAW_BUDGET) startTransition(show);
      else show();
    });
    return () => {
      clearTimeout(timer);
      cancel();
    };
  }, [children, pending]);

  const shown = !pending ? { markdown: children, tree, names, issues } : late !== children ? drawn : undefined;
  const shownMarkdown = shown?.markdown;
  const shownTree = shown?.tree;
  const shownNames = shown?.names;
  const shownIssues = shown?.issues;
  const rendered = useMemo(
    () =>
      shownTree
        ? render(shownMarkdown ?? '', shownTree, shownNames ?? noNames, shownIssues ?? noRefs, headingLevel)
        : null,
    [shownMarkdown, shownTree, shownNames, shownIssues, headingLevel],
  );
  const tasks = {
    markdown: shownMarkdown ?? children,
    // Only the text as it is now: a box of an older one may stand somewhere else.
    toggle:
      onToggleTask &&
      ((offset: number, checked: boolean) => {
        const next = shownMarkdown === children ? setTask(children, offset, checked) : null;
        if (next !== null) onToggleTask(next);
        return next !== null;
      }),
  };
  return (
    <div
      aria-busy={pending || undefined}
      className={cx(
        'min-w-0 break-words text-reading text-text-primary [--md-fill:var(--color-row)]',
        rendered === null ? 'whitespace-pre-wrap' : 'flex flex-col gap-3',
        pending && rendered === null && late !== children && 'invisible',
        className,
      )}
    >
      {rendered ? <Tasks.Provider value={tasks}>{rendered}</Tasks.Provider> : children}
    </div>
  );
}

/** The elements of the tree. */
function render(
  markdown: string,
  tree: Root,
  names: MentionNames,
  issues: IssueRefs,
  headingLevel: MarkdownHeadingLevel,
): ReactNode {
  // Called, not rendered as an element, so it is worked out only when what it shows changes. It has no hooks.
  return ReactMarkdown({
    remarkPlugins: [[remarkGivenTree, { tree }]],
    // Mentions first: a task's box is named by the text of its item as it shows, never by a name typed into a link.
    rehypePlugins: [[rehypeMentions, { names }], rehypeTasks, [rehypeIssueRefs, { refs: issues }], rehypeLinkedImages],
    allowedElements,
    unwrapDisallowed: true,
    urlTransform: markdownUrl,
    components: componentsFor(headingLevel),
    children: markdown,
  });
}
