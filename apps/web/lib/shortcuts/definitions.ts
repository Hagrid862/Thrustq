/**
 * Every keyboard shortcut of the web app, once (the README table, platform-differences.md). Key handling,
 * keycaps, tooltips, menus and `aria-keyshortcuts` all read this table; nothing writes a key as a string.
 * No customization (Later) and no key sequences: the docs define neither.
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
  /** Also works while typing in a field. Never for a character a field would receive. */
  whileTyping?: boolean;
  /** Keeps firing while the key is held (moving a selection). */
  repeat?: boolean;
};

/** Checks the table and returns it: a key may mean one thing per scope. */
export function defineShortcuts<Id extends string>(definitions: Record<Id, ShortcutDefinition>) {
  const taken = new Map<string, string>();
  for (const [id, { scope, keys, whileTyping }] of Object.entries<ShortcutDefinition>(definitions)) {
    for (const chord of keys) {
      if (whileTyping && isTypedCharacter(chord)) {
        throw new Error(`Shortcut "${id}" types a character, so it can't work while typing.`);
      }
      const press = `${scope} ${chordId(chord)}`;
      const other = taken.get(press);
      if (other) throw new Error(`Duplicate shortcut in scope "${scope}": "${other}" and "${id}".`);
      taken.set(press, id);
    }
  }
  return definitions;
}

const letter = (scope: ShortcutScope, key: string, label: string): ShortcutDefinition => ({
  scope,
  label,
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
  'toggle-sidebar': {
    scope: 'global',
    label: 'Toggle sidebar',
    keys: [{ key: '\\', mod: true, code: 'Backslash' }],
    whileTyping: true,
  },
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
  /** The Inbox (#436): the selected notification, unread to read and read to unread. */
  'inbox.toggle-read': letter('list', 'u', 'Mark notification as read or unread'),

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
  /** #693, as in Linear. */
  'issue.copy-branch': {
    scope: 'issue',
    label: 'Copy git branch name',
    keys: [{ key: '.', mod: true, shift: true, code: 'Period' }],
    whileTyping: true,
  },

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
  return shortcutDefinition(id).keys.some(
    (chord) => (!isCharacterKey(chord) || singleKeyShortcutsEnabled()) && matchesChord(event, chord, apple),
  );
}

/** The keycap text of a shortcut. */
export function shortcutText(id: ShortcutId, apple: boolean) {
  return formatChord(shortcutDefinition(id).keys[0], apple);
}

export function shortcutSpokenText(id: ShortcutId, apple: boolean) {
  return speakChord(shortcutDefinition(id).keys[0], apple);
}

/**
 * The `aria-keyshortcuts` value, every key of the shortcut. Without `apple` (a server render, where the
 * platform is unknown) a `⌘` / `Ctrl` shortcut lists both. Without `characterKeys` (the person turned single-key
 * shortcuts off) the keys that no longer work are left out; `undefined` when none is left.
 */
export function ariaKeyShortcuts(id: ShortcutId, apple?: boolean, characterKeys = true) {
  const platforms = apple === undefined ? [true, false] : [apple];
  const values = shortcutDefinition(id)
    .keys.filter((chord) => characterKeys || !isCharacterKey(chord))
    .flatMap((chord) => platforms.map((value) => ariaChord(chord, value)));
  return values.length === 0 ? undefined : [...new Set(values)].join(' ');
}
