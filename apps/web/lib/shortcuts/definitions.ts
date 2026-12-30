/**
 * Every keyboard shortcut of the web app, once (the README table, platform-differences.md). Key handling,
 * keycaps, tooltips, menus and `aria-keyshortcuts` all read this table; nothing writes a key as a string.
 * No customization (Later). A sequence (`G` then `I`, #699) is a shortcut with `after`: the registry waits for the
 * second key.
 */
import {
  ariaChord,
  type Chord,
  chordId,
  formatChord,
  isCharacterKey,
  isTypedCharacter,
  matchesChord,
  speakChord,
} from './keys';
import { isApplePlatform } from './platform';
import { singleKeyShortcutsEnabled } from './preference';

/**
 * Where a shortcut works. `issue` acts on the selected or open issue, `dialog` inside an open dialog. In
 * this order, the first scope with a handler gets the key. `editor` keys are never registered: the
 * Markdown editor matches them on its own `keydown` (`matchesShortcut`), so they act only while it has focus.
 */
export const shortcutScopes = ['editor', 'dialog', 'issue', 'board', 'list', 'global'] as const;
export type ShortcutScope = (typeof shortcutScopes)[number];

export type ShortcutDefinition = {
  scope: ShortcutScope;
  /** The action in words, as buttons and menus write it. */
  label: string;
  /** Any of these presses it. The first is the one hints show. */
  keys: readonly [Chord, ...Chord[]];
  /** The key pressed first: `keys` then counts only as the second of a sequence (`G` then `I`). */
  after?: Chord;
  /** Also works while typing in a field. Never for a character a field would receive. */
  whileTyping?: boolean;
  /** Keeps firing while the key is held (moving a selection). */
  repeat?: boolean;
};

/** Checks the table and returns it: a key may mean one thing per scope. */
export function defineShortcuts<Id extends string>(definitions: Record<Id, ShortcutDefinition>) {
  const taken = new Map<string, string>();
  const all = Object.entries<ShortcutDefinition>(definitions);
  for (const [id, { scope, keys, after, whileTyping }] of all) {
    for (const chord of keys) {
      if (whileTyping && isTypedCharacter(after ?? chord)) {
        throw new Error(`Shortcut "${id}" types a character, so it can't work while typing.`);
      }
      const press = `${scope} ${pressId(chord, after)}`;
      const other = taken.get(press);
      if (other) throw new Error(`Duplicate shortcut in scope "${scope}": "${other}" and "${id}".`);
      taken.set(press, id);
    }
  }
  // A key that starts a sequence can't also act alone: it would never be clear which was meant.
  for (const [id, { scope, after }] of all) {
    const other = after && taken.get(`${scope} ${chordId(after)}`);
    if (other) throw new Error(`"${other}" uses the key that starts "${id}".`);
  }
  return definitions;
}

/** One press, or the two of a sequence, as one string. */
export const pressId = (chord: Chord, after?: Chord) =>
  after ? `${chordId(after)} ${chordId(chord)}` : chordId(chord);

const letter = (scope: ShortcutScope, key: string, label: string): ShortcutDefinition => ({
  scope,
  label,
  keys: [{ key }],
});

/** `G` then a letter goes to a page; `O` then a letter opens something picked from a list. */
const sequence = (leader: 'g' | 'o', key: string, label: string): ShortcutDefinition => ({
  scope: 'global',
  label,
  after: { key: leader },
  keys: [{ key }],
});

export const shortcuts = defineShortcuts({
  'command-menu': {
    scope: 'global',
    label: 'Open command menu',
    keys: [{ key: 'k', mod: true }],
    whileTyping: true,
  },
  'create-issue': letter('global', 'c', 'Create issue'),
  search: { scope: 'global', label: 'Search issues', keys: [{ key: '/' }] },
  /** Narrows the list or board on screen (#706). In its field the key is the browser's again. */
  'find-in-view': { scope: 'global', label: 'Find in view', keys: [{ key: 'f', mod: true }] },
  /** The Display menu of the list or board on screen (#775), as in Linear. */
  'view.display': { scope: 'global', label: 'Display options', keys: [{ key: 'v', shift: true }] },
  'toggle-sidebar': {
    scope: 'global',
    label: 'Toggle sidebar',
    keys: [{ key: '\\', mod: true, code: 'Backslash' }],
    whileTyping: true,
  },
  /** The sheet of every shortcut (#699). */
  help: { scope: 'global', label: 'Keyboard shortcuts', keys: [{ key: '?' }] },

  'go.inbox': sequence('g', 'i', 'Go to Inbox'),
  'go.my-issues': sequence('g', 'm', 'Go to My issues'),
  'go.triage': sequence('g', 't', 'Go to Triage'),
  'go.current-cycle': sequence('g', 'v', 'Go to current cycle'),
  'go.cycles': sequence('g', 'c', 'Go to cycles'),
  'go.settings': sequence('g', 's', 'Go to settings'),
  'open.issue': sequence('o', 'i', 'Open issue…'),
  'open.project': sequence('o', 'p', 'Open project…'),
  'open.team': sequence('o', 't', 'Open team…'),
  'open.view': sequence('o', 'v', 'Open view…'),
  'open.favorite': sequence('o', 'f', 'Open favorite…'),
  /** For someone in several workspaces (#716). */
  'open.workspace': sequence('o', 'w', 'Switch workspace…'),

  /** Handled by the `Esc` order of the registry (`registerEscape`), not as an ordinary shortcut. */
  close: { scope: 'global', label: 'Close / go back', keys: [{ key: 'Escape' }] },

  'list.next': { scope: 'list', label: 'Move down', keys: [{ key: 'j' }, { key: 'ArrowDown' }], repeat: true },
  'list.previous': { scope: 'list', label: 'Move up', keys: [{ key: 'k' }, { key: 'ArrowUp' }], repeat: true },
  'list.open': { scope: 'list', label: 'Open issue', keys: [{ key: 'Enter' }] },
  /** Bulk edit (#453, P16): the issues `S P A I L` and the commands act on together. `Esc` clears them. */
  'list.mark': letter('list', 'x', 'Select or deselect issue'),
  'list.extend-down': {
    scope: 'list',
    label: 'Extend selection down',
    keys: [{ key: 'j', shift: true }],
    repeat: true,
  },
  'list.extend-up': { scope: 'list', label: 'Extend selection up', keys: [{ key: 'k', shift: true }], repeat: true },
  'list.select-all': { scope: 'list', label: 'Select all issues', keys: [{ key: 'a', mod: true }] },
  /** A side panel with the selected issue (#699); it follows the selection. `Space` or `Esc` closes it. */
  'list.peek': { scope: 'list', label: 'Peek at issue', keys: [{ key: ' ' }] },
  /** The Inbox (#436): the selected notification, unread to read and read to unread. */
  'inbox.toggle-read': letter('list', 'u', 'Mark notification as read or unread'),
  /** As in Linear (#704). */
  'inbox.snooze': letter('list', 'h', 'Snooze notification'),
  'inbox.delete': { scope: 'list', label: 'Delete notification', keys: [{ key: 'Backspace' }, { key: 'Delete' }] },
  'inbox.archive': letter('list', 'e', 'Archive notification or move it back'),
  'inbox.mark-all-read': { scope: 'list', label: 'Mark all notifications as read', keys: [{ key: 'u', shift: true }] },

  'board.down': { scope: 'board', label: 'Move down', keys: [{ key: 'ArrowDown' }, { key: 'j' }], repeat: true },
  'board.up': { scope: 'board', label: 'Move up', keys: [{ key: 'ArrowUp' }, { key: 'k' }], repeat: true },
  'board.left': { scope: 'board', label: 'Move left', keys: [{ key: 'ArrowLeft' }], repeat: true },
  'board.right': { scope: 'board', label: 'Move right', keys: [{ key: 'ArrowRight' }], repeat: true },
  'board.open': { scope: 'board', label: 'Open issue', keys: [{ key: 'Enter' }] },
  /** Bulk edit (#453, P16), as in the list. */
  'board.mark': letter('board', 'x', 'Select or deselect issue'),
  'board.extend-down': {
    scope: 'board',
    label: 'Extend selection down',
    keys: [{ key: 'j', shift: true }],
    repeat: true,
  },
  'board.extend-up': { scope: 'board', label: 'Extend selection up', keys: [{ key: 'k', shift: true }], repeat: true },
  'board.select-all': { scope: 'board', label: 'Select all issues', keys: [{ key: 'a', mod: true }] },
  /** Picks the selected card up and, while it is up, drops it. `←` `→` (`board.left`, `board.right`) then choose its status. */
  'board.lift': { scope: 'board', label: 'Pick up or drop card', keys: [{ key: ' ' }] },

  'issue.set-status': letter('issue', 's', 'Set status'),
  'issue.set-priority': letter('issue', 'p', 'Set priority'),
  'issue.assign': letter('issue', 'a', 'Assign to…'),
  'issue.assign-to-me': letter('issue', 'i', 'Assign to me'),
  'issue.add-labels': letter('issue', 'l', 'Add labels'),
  /** As in Linear (#775). */
  'issue.set-estimate': { scope: 'issue', label: 'Set estimate…', keys: [{ key: 'e', shift: true }] },
  'issue.set-due-date': { scope: 'issue', label: 'Set due date…', keys: [{ key: 'd', shift: true }] },
  /** As in Linear: opens the command menu's cycles for the issue, or for the marked ones. */
  'issue.add-to-cycle': { scope: 'issue', label: 'Add to cycle…', keys: [{ key: 'c', shift: true }] },
  'issue.remind': { scope: 'issue', label: 'Remind me…', keys: [{ key: 'h', shift: true }] },
  /** #693, as in Linear. */
  'issue.copy-branch': {
    scope: 'issue',
    label: 'Copy git branch name',
    keys: [{ key: '.', mod: true, shift: true, code: 'Period' }],
    whileTyping: true,
  },
  /** On the issue page, through the list it was opened from (#699). */
  'issue.next': letter('issue', 'j', 'Next issue (on an issue’s page)'),
  'issue.previous': letter('issue', 'k', 'Previous issue (on an issue’s page)'),

  submit: {
    scope: 'dialog',
    label: 'Submit (also posts a comment and saves a description)',
    keys: [{ key: 'Enter', mod: true }],
    whileTyping: true,
  },
  'create-from-title': { scope: 'dialog', label: 'Create issue from quick create', keys: [{ key: 'Enter' }] },
  'add-details': {
    scope: 'dialog',
    label: 'Add details in quick create',
    keys: [{ key: 'Enter', shift: true }],
    whileTyping: true,
  },
  'switch-project': { scope: 'dialog', label: 'Switch project in quick create', keys: [{ key: 'Tab' }] },

  // Formatting in the Markdown editor (`markdown-editor.tsx`). `⌘K` stays the command menu, so a link is made by
  // pasting a URL over selected text. `Tab` is never taken: it moves focus, so the field can't trap anyone.
  'editor.bold': { scope: 'editor', label: 'Bold', keys: [{ key: 'b', mod: true }], whileTyping: true },
  'editor.italic': { scope: 'editor', label: 'Italic', keys: [{ key: 'i', mod: true }], whileTyping: true },
  'editor.code': { scope: 'editor', label: 'Code', keys: [{ key: 'e', mod: true }], whileTyping: true },
  'editor.strikethrough': {
    scope: 'editor',
    label: 'Strikethrough',
    keys: [{ key: 'x', mod: true, shift: true }],
    whileTyping: true,
  },
  'editor.indent': {
    scope: 'editor',
    label: 'Indent',
    keys: [{ key: ']', mod: true, code: 'BracketRight' }],
    whileTyping: true,
  },
  'editor.outdent': {
    scope: 'editor',
    label: 'Outdent',
    keys: [{ key: '[', mod: true, code: 'BracketLeft' }],
    whileTyping: true,
  },
});

export type ShortcutId = keyof typeof shortcuts;

export const shortcutDefinition = (id: ShortcutId): ShortcutDefinition => shortcuts[id];

/**
 * For a key handled where it happens (`⌘Enter` in a comment field, `P` on a chip of the create dialog): is this event
 * that shortcut? A single character is not while the person has those off.
 */
export function matchesShortcut(event: KeyboardEvent, id: ShortcutId, apple = isApplePlatform()) {
  const { keys, after } = shortcutDefinition(id);
  // A sequence takes two events: only the registry can tell.
  if (after) return false;
  return keys.some(
    (chord) => (!isCharacterKey(chord) || singleKeyShortcutsEnabled()) && matchesChord(event, chord, apple),
  );
}

/** The keys of a shortcut's hint, one keycap each: `['⌘K']`, or `['G', 'I']` for a sequence. */
export function shortcutKeycaps(id: ShortcutId, apple: boolean): string[] {
  const { keys, after } = shortcutDefinition(id);
  return (after ? [after, keys[0]] : [keys[0]]).map((chord) => formatChord(chord, apple));
}

/** The keycap text of a shortcut. */
export function shortcutText(id: ShortcutId, apple: boolean) {
  return shortcutKeycaps(id, apple).join(' then ');
}

export function shortcutSpokenText(id: ShortcutId, apple: boolean) {
  const { keys, after } = shortcutDefinition(id);
  return (after ? [after, keys[0]] : [keys[0]]).map((chord) => speakChord(chord, apple)).join(' then ');
}

/**
 * The `aria-keyshortcuts` value, every key of the shortcut. Without `apple` (a server render, where the
 * platform is unknown) a `⌘` / `Ctrl` shortcut lists both. Without `characterKeys` (the person turned single-key
 * shortcuts off) the keys that no longer work are left out; `undefined` when none is left.
 */
export function ariaKeyShortcuts(id: ShortcutId, apple?: boolean, characterKeys = true) {
  // `aria-keyshortcuts` lists alternatives: it has no way to write a sequence.
  if (shortcutDefinition(id).after) return undefined;
  const platforms = apple === undefined ? [true, false] : [apple];
  const values = shortcutDefinition(id)
    .keys.filter((chord) => characterKeys || !isCharacterKey(chord))
    .flatMap((chord) => platforms.map((value) => ariaChord(chord, value)));
  return values.length === 0 ? undefined : [...new Set(values)].join(' ');
}
