/**
 * One key combination: how it matches a `keydown`, and how it is written.
 *
 * `event.key` is what the person's layout produces and `event.code` is the physical key. Which one counts
 * depends on the kind of shortcut:
 *
 * - **Letters** (`C`, `J`, `⌘K`) match `key`, so they follow the letter printed on the key (AZERTY, Dvorak).
 *   Only when the layout produces no Latin letter at all (Cyrillic, Greek, Hebrew) does `code` count.
 * - **Characters without a modifier** (`/`) match `key` only. `Shift` and `AltGr` are allowed: they are how
 *   some layouts type the character (`Shift+7` is `/` in German).
 * - **Characters with `⌘` / `Ctrl`** (`⌘\`) match `key`, or the physical key in `code`. Windows reports
 *   `AltGr` as `Ctrl`+`Alt`, so where `\` needs `AltGr` the character can't be told apart from typing it and
 *   never fires; `Ctrl` with the key in the US backslash position (`#` in German and British) does. One with `Shift` too
 *   (`⌘⇧.`) matches the physical key only, since `Shift` changes the character.
 * - **Named keys** (`Enter`, `Escape`, arrows, `Tab`) match `key`, with exactly the modifiers given.
 */
export type Chord = {
  /** `KeyboardEvent.key`: a letter, a character or a key name. */
  key: string;
  /** `⌘` on Apple platforms, `Ctrl` elsewhere. */
  mod?: boolean;
  shift?: boolean;
  /** The physical key that also counts, for a character with `mod`. */
  code?: string;
};

function isLetter(key: string) {
  return /^[a-z]$/i.test(key);
}

/** A single printed character that isn't a letter: `/`, `\`. */
function isSymbol(key: string) {
  return key.length === 1 && !isLetter(key);
}

/** A layout that types something outside ASCII where a Latin letter would be. */
function isNonLatin(key: string) {
  return key.length === 1 && key.charCodeAt(0) > 127;
}

/** A letter, digit, punctuation or symbol without `⌘` / `Ctrl`: the keys a person can turn off (WCAG 2.1.4). */
export function isCharacterKey(chord: Chord) {
  return !chord.mod && chord.key.length === 1 && chord.key !== ' ';
}

/** A single character is typed into a field when pressed without `⌘` / `Ctrl`. */
export function isTypedCharacter(chord: Chord) {
  return !chord.mod && chord.key.length === 1;
}

export function matchesChord(event: KeyboardEvent, chord: Chord, apple: boolean): boolean {
  const mod = apple ? event.metaKey : event.ctrlKey;
  const otherMod = apple ? event.ctrlKey : event.metaKey;
  const altGraph = event.getModifierState?.('AltGraph') ?? false;

  if (isSymbol(chord.key)) {
    if (chord.mod) {
      if (!mod || otherMod) return false;
      const shiftAsWritten = event.shiftKey === Boolean(chord.shift);
      if (chord.code && event.code === chord.code && !event.altKey && shiftAsWritten && !altGraph) return true;
      // With `Shift` in the chord the character typed is another one (`>` for `.`), so only the physical key counts.
      if (chord.shift) return false;
      // On Apple platforms `Option` is part of typing the character; elsewhere `Alt` here means `AltGr`.
      return event.key === chord.key && (apple || (!event.altKey && !altGraph));
    }
    if (event.key !== chord.key) return false;
    if (altGraph) return true;
    return !event.ctrlKey && !event.metaKey && (apple || !event.altKey);
  }

  if (event.altKey || altGraph || event.shiftKey !== Boolean(chord.shift)) return false;
  if (chord.mod ? !mod || otherMod : event.ctrlKey || event.metaKey) return false;
  if (!isLetter(chord.key)) return event.key === chord.key;
  if (event.key.toLowerCase() === chord.key.toLowerCase()) return true;
  return isNonLatin(event.key) && event.code === `Key${chord.key.toUpperCase()}`;
}

/** Two chords that are the same press, for finding duplicates. */
export function chordId(chord: Chord) {
  return [chord.mod && 'mod', chord.shift && 'shift', chord.key.toLowerCase()].filter(Boolean).join('+');
}

const visible: Record<string, string> = {
  Escape: 'Esc',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  ' ': 'Space',
};

const spoken: Record<string, string> = {
  ArrowUp: 'Up arrow',
  ArrowDown: 'Down arrow',
  ArrowLeft: 'Left arrow',
  ArrowRight: 'Right arrow',
  '/': 'Slash',
  '.': 'Period',
  '\\': 'Backslash',
  ' ': 'Space',
};

function keyName(key: string, names: Record<string, string>) {
  return names[key] ?? (key.length === 1 ? key.toUpperCase() : key);
}

/** The keycap text: `⌘K` on Apple platforms, `Ctrl K` elsewhere; letters are uppercase (glossary). */
export function formatChord(chord: Chord, apple: boolean) {
  const key = keyName(chord.key, visible);
  const modifiers = [chord.mod && (apple ? '⌘' : 'Ctrl'), chord.shift && (apple ? '⇧' : 'Shift')].filter(Boolean);
  return [...modifiers, key].join(apple ? '' : ' ');
}

/** How a screen reader says the keycap: "Command K", not the symbol (accessibility.md, "Screen readers"). */
export function speakChord(chord: Chord, apple: boolean) {
  const modifiers = [chord.mod && (apple ? 'Command' : 'Control'), chord.shift && 'Shift'].filter(Boolean);
  return [...modifiers, keyName(chord.key, spoken)].join(' ');
}

/** The `aria-keyshortcuts` form: `Meta+K`, `Control+K`, `ArrowDown`. */
export function ariaChord(chord: Chord, apple: boolean) {
  const modifiers = [chord.mod && (apple ? 'Meta' : 'Control'), chord.shift && 'Shift'].filter(Boolean);
  const key = chord.key === ' ' ? 'Space' : chord.key.length === 1 ? chord.key.toUpperCase() : chord.key;
  return [...modifiers, key].join('+');
}
