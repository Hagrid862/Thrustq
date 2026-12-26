/**
 * What the command menu (`⌘K`, F12, #193) lists, in types. The menu itself knows no action: screens register
 * `CommandSource`s while they can act (`useRegisterCommands`), and the menu lists what is registered. So the issue's
 * actions (#194) and the jump to an issue (#195) are added by registering a source, not by editing the menu.
 */
import type { Icon as TablerIcon } from '@tabler/icons-react';
import type { MatchRange } from '@thrustq/shared';
import type { ReactNode } from 'react';
import type { ShortcutId } from '../shortcuts/definitions';

/**
 * The groups of the list, in the order they show (`command/group`, components.md). A new kind of result adds a row
 * here. Everything the empty query shows comes first (`actions`, then `navigation`).
 */
export const commandGroups = {
  /** The issue in context: the selected row or the open issue (#194). First, because it is what `⌘K` is most often for. */
  issue: { label: 'Issue' },
  // The issues opened last (#699), while nothing is typed.
  recent: { label: 'Recently viewed' },
  actions: { label: 'Commands' },
  navigation: { label: 'Go to' },
  // The searches made last (#706), in the `/` step while nothing is typed.
  searches: { label: 'Recent searches' },
  teams: { label: 'Teams' },
  projects: { label: 'Projects' },
  views: { label: 'Views' },
  issues: { label: 'Issues' },
  documents: { label: 'Documents' },
  // The values of a nested step (#194): the step's chip names it, the group says what is being picked.
  status: { label: 'Status' },
  priority: { label: 'Priority' },
  assignee: { label: 'Assignee' },
  labels: { label: 'Labels' },
  cycles: { label: 'Cycles' },
  milestones: { label: 'Milestones' },
  due: { label: 'Due date' },
  estimate: { label: 'Estimate' },
  theme: { label: 'Theme' },
} as const;

export type CommandGroupId = keyof typeof commandGroups;

export const commandGroupOrder = Object.keys(commandGroups) as CommandGroupId[];

/** What a command may do to the menu it runs in. */
export type CommandRunContext = {
  /** Closes the menu. A command that opens a page or a dialog closes it first. */
  close: () => void;
  /**
   * Runs `then` once the menu is gone and focus is back where it came from. For a command that opens a dialog, which
   * would otherwise start while the menu still holds focus.
   */
  afterClose: (then: () => void) => void;
};

/**
 * A nested step (F12 step 3): the list is replaced by `commands` and a chip with `title` shows in the input. The
 * commands are the ones to pick from, read when the step opens.
 */
export type CommandStep = {
  /** The step's name, on the chip: "Go to project". Also part of the input's accessible name. */
  title: string;
  /** The input's placeholder inside the step: "Find a project…". */
  placeholder: string;
  commands: readonly Command[];
  /**
   * A step that searches instead of listing (`/`, F11): called with the trimmed, non-empty query, and its commands are
   * listed as they are, not filtered again. With nothing typed the step lists `commands`, which most leave empty
   * (the search step lists the recent searches there, #706).
   */
  search?: (query: string) => readonly Command[];
};

export type Command = {
  /** Unique among everything registered. */
  id: string;
  /** Verb first (glossary): "Go to My issues", "Create issue". What the query is matched against. */
  title: string;
  group: CommandGroupId;
  icon?: TablerIcon;
  /** The icon's color instead of `text/secondary`: a project's own. */
  iconClassName?: string;
  /** While nothing is typed, listed after the other commands of its group. */
  last?: boolean;
  /** A ready-made leading element instead of `icon`: an issue's status icon, which isn't a Tabler icon. */
  leading?: ReactNode;
  /** A quiet reference before the title (an issue's ID), never matched: results from `search` aren't filtered. */
  reference?: string;
  /** A quieter line after the title (a project's team). Matched by the query, like the title. */
  description?: string;
  /** A value that is on the issue (its status, a label it has): the context menu (#694) checks it. */
  checked?: boolean;
  /** Where the typed words are in `title`, marked in the row. Only a search result has them: the row never matches itself. */
  titleRanges?: readonly MatchRange[];
  /** The same for `description`. Not marked while `disabledReason` takes the place of the description. */
  descriptionRanges?: readonly MatchRange[];
  /** More words that find it, not shown. */
  keywords?: readonly string[];
  /** The key of the action in the shortcut table; the menu shows it, never a string of its own. */
  shortcut?: ShortcutId;
  /**
   * Found only by the start of its title (`assign…`), never by a later word, its keywords or description. For a
   * command that changes something on Enter, so a fragment like `me` meant for another command can't run it.
   */
  titleStartOnly?: boolean;
  /**
   * With `titleStartOnly`: found only once the query has this many words, so the first word alone (`mark`), which is
   * also the start of an issue's title, can't run a command that is hard to undo on `Enter`.
   */
  minQueryWords?: number;
  /** Listed only once something is typed: the many teams and projects stay out of the empty menu. */
  searchOnly?: boolean;
  /**
   * Listed only while nothing is typed: a command that would otherwise rank above the results the typed words find
   * (so `Enter` on "search results" opens the issue, not the search step).
   */
  idleOnly?: boolean;
  /** Shows the chevron of a command that continues in a step, which `run` returns. */
  opensStep?: boolean;
  /**
   * Why it can't run now ("Needs a connection"). The row stays in the list, in `text/disabled`, says the reason in
   * place of its description and is `aria-disabled`; picking it does nothing and keeps the menu open.
   */
  disabledReason?: string;
  /** Runs when picked. Returning a step keeps the menu open and continues in it; otherwise close it with `close`. */
  // biome-ignore lint/suspicious/noConfusingVoidType: most commands return nothing, which `undefined` would not accept.
  run: (menu: CommandRunContext) => void | CommandStep;
};

/**
 * What one screen contributes while it is mounted. `search` adds results that depend on the query (the issues of
 * #195): called with the trimmed, non-empty query, and its commands are listed as they are, not filtered again.
 */
export type CommandSource = {
  /** Unique among the registered sources. */
  id: string;
  commands: readonly Command[];
  search?: (query: string) => readonly Command[];
};

/** What the list shows: the matches in group order, and the same commands in a flat run for the arrow keys. */
export type CommandResults = {
  groups: { id: CommandGroupId; label: string; commands: Command[] }[];
  flat: Command[];
  /** The query was typed and nothing matches ("No results"). */
  empty: boolean;
};

export type { ShortcutId };
