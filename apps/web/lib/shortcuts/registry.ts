/**
 * The one key listener of the app. Screens register a handler for a shortcut of the table
 * (`definitions.ts`) while they can act on it, usually through `useShortcut` and `useEscape`.
 *
 * A key reaches a handler unless:
 * - something nearer already took it (`defaultPrevented`), or an input method is composing;
 * - the person is typing and the shortcut isn't marked `whileTyping`;
 * - a menu, popover, picker or dialog is open and the shortcut isn't in the `dialog` scope (or the handler
 *   accepts that overlay with `inOverlay`);
 * - the focused control needs the key itself (`Enter` on a button);
 * - it is a single character and the person turned those off (`preference.ts`); a shortcut's other keys still work.
 *
 * A sequence (`G` then `I`) starts when its first key reaches this listener by the rules above and a shortcut that
 * follows it is bound. The next character key is then the second one: it runs that shortcut or, when none matches,
 * does nothing, so a mistyped sequence never creates or changes anything. It ends after `SEQUENCE_TIMEOUT_MS`, on
 * `Esc` and on a click.
 *
 * `Esc` goes, one press at a time, to: an open tooltip or overlay (they close themselves), the field being
 * typed in (it handles its own), then the newest `layer` (a peeking sidebar, an open filter panel), and
 * last `back` (the issue view returns to the list).
 */
import { pressId, type ShortcutId, shortcutDefinition, shortcutScopes, shortcuts } from './definitions';
import { isTextEntry, isTooltipOpen, openOverlay, targetNeedsKey } from './dom';
import { type Chord, isCharacterKey, matchesChord } from './keys';
import { isApplePlatform } from './platform';
import { singleKeyShortcutsEnabled } from './preference';

/** Return `false` to decline the key: it then goes on as if there were no handler. */
export type ShortcutHandler = (event: KeyboardEvent) => unknown;

export type ShortcutOptions = {
  /** Lets the shortcut work over this overlay (the sidebar's toggle inside its own drawer). */
  inOverlay?: (overlay: Element) => boolean;
};

export type EscapeOptions = {
  /** `layer`: something to close, newest first. `back`: leaving the page, at most one, tried last. */
  level?: 'layer' | 'back';
  whileTyping?: boolean;
};

type Registration = ShortcutOptions & { id: ShortcutId; handler: ShortcutHandler };
type EscapeRegistration = Required<EscapeOptions> & { handler: ShortcutHandler };

const registrations = new Set<Registration>();
const escapes = new Set<EscapeRegistration>();

/** How long the second key of a sequence may take. */
export const SEQUENCE_TIMEOUT_MS = 1500;

/** The first key of a sequence, while the second is awaited. */
let pending: { leader: Chord; timer: ReturnType<typeof setTimeout> } | null = null;

function endSequence() {
  if (pending) clearTimeout(pending.timer);
  pending = null;
}

/** Keys that are no second key on their own: the person is still reaching for one. */
const modifierKeys = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'CapsLock']);

/** What was open when the key went down: by the time it bubbles up, the overlay that took it may be gone. */
const pressed = new WeakMap<KeyboardEvent, { overlay: Element | null; tooltip: boolean }>();

const snapshot = () => ({ overlay: openOverlay(), tooltip: isTooltipOpen() });

function onKeyDownCapture(event: KeyboardEvent) {
  pressed.set(event, snapshot());
}

function targetOf(event: KeyboardEvent) {
  const [target] = event.composedPath();
  return target instanceof Element ? target : document.body;
}

function runEscape(event: KeyboardEvent, target: Element) {
  const { overlay, tooltip } = pressed.get(event) ?? snapshot();
  if (overlay || tooltip || event.repeat) return;
  const typing = isTextEntry(target);
  const newestFirst = [...escapes].reverse();
  const order = [
    ...newestFirst.filter((entry) => entry.level === 'layer'),
    ...newestFirst.filter((entry) => entry.level === 'back'),
  ];
  for (const entry of order) {
    if (typing && !entry.whileTyping) continue;
    if (entry.handler(event) === false) continue;
    event.preventDefault();
    return;
  }
}

function onKeyDown(event: KeyboardEvent) {
  // 229 is what browsers report while an input method composes a character.
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
  const apple = isApplePlatform();
  const target = targetOf(event);

  if (shortcuts.close.keys.some((chord) => matchesChord(event, chord, apple))) {
    if (pending) {
      endSequence();
      event.preventDefault();
      return;
    }
    runEscape(event, target);
    return;
  }

  const { overlay } = pressed.get(event) ?? snapshot();
  const typing = isTextEntry(target);
  const characterKeys = singleKeyShortcutsEnabled();

  if (pending) {
    if (modifierKeys.has(event.key)) return;
    const { leader } = pending;
    endSequence();
    // A field, an overlay or a chord with `⌘` takes the key as usual; a plain character was meant for the sequence.
    if (!typing && !overlay && !event.ctrlKey && !event.metaKey && event.key.length === 1) {
      event.preventDefault();
      const next = [...registrations].find((registration) => {
        const { after, keys } = shortcutDefinition(registration.id);
        return after?.key === leader.key && keys.some((chord) => matchesChord(event, chord, apple));
      });
      next?.handler(event);
      return;
    }
  }

  for (const scope of shortcutScopes) {
    for (const registration of registrations) {
      const definition = shortcutDefinition(registration.id);
      const pressedChord = definition.keys.some(
        (chord) => (characterKeys || !isCharacterKey(chord)) && matchesChord(event, chord, apple),
      );
      if (definition.scope !== scope || definition.after || !pressedChord) continue;
      if (typing && !definition.whileTyping) continue;
      if (overlay && scope !== 'dialog' && !registration.inOverlay?.(overlay)) continue;
      if (targetNeedsKey(event, target)) continue;
      // A held key doesn't repeat an action, but the browser doesn't get it either.
      if (event.repeat && !definition.repeat) {
        event.preventDefault();
        return;
      }
      if (registration.handler(event) === false) continue;
      event.preventDefault();
      return;
    }
  }

  if (typing || overlay || event.repeat || !characterKeys || targetNeedsKey(event, target)) return;
  for (const registration of registrations) {
    const { after } = shortcutDefinition(registration.id);
    if (!after || !matchesChord(event, after, apple)) continue;
    pending = { leader: after, timer: setTimeout(endSequence, SEQUENCE_TIMEOUT_MS) };
    event.preventDefault();
    return;
  }
}

function listen() {
  window.addEventListener('keydown', onKeyDownCapture, true);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('pointerdown', endSequence, true);
}

function unlisten() {
  if (registrations.size > 0 || escapes.size > 0) return;
  window.removeEventListener('keydown', onKeyDownCapture, true);
  window.removeEventListener('keydown', onKeyDown);
  window.removeEventListener('pointerdown', endSequence, true);
  endSequence();
}

/**
 * Binds a shortcut until the returned function is called. Its key being bound already in the same scope is a
 * bug: two handlers for one key, and which one wins would depend on render order. It throws in development and
 * tests. Production only logs it and keeps the first binding: callers register in effects, where a throw would
 * replace the page with the error boundary.
 */
export function registerShortcut(id: ShortcutId, handler: ShortcutHandler, options: ShortcutOptions = {}) {
  if (id === 'close') throw new Error('Register "close" with registerEscape.');
  const { scope, keys, after } = shortcutDefinition(id);
  if (scope === 'editor') throw new Error(`"${id}" belongs to the editor: match it with matchesShortcut.`);
  const mine = new Set(keys.map((chord) => pressId(chord, after)));
  for (const other of registrations) {
    const definition = shortcutDefinition(other.id);
    if (definition.scope === scope && definition.keys.some((chord) => mine.has(pressId(chord, definition.after)))) {
      const message = `Shortcut "${id}" is already bound in scope "${scope}" (by "${other.id}").`;
      if (process.env.NODE_ENV !== 'production') throw new Error(message);
      console.error(message);
      // Nothing was bound, so there is nothing to undo, and the first binding stays.
      return () => {};
    }
  }
  const registration = { ...options, id, handler };
  registrations.add(registration);
  listen();
  return () => {
    registrations.delete(registration);
    unlisten();
  };
}

/** Adds a step to the `Esc` order until the returned function is called. */
export function registerEscape(handler: ShortcutHandler, { level = 'layer', whileTyping = false }: EscapeOptions = {}) {
  if (level === 'back' && [...escapes].some((entry) => entry.level === 'back')) {
    throw new Error('A page has one "back": it is already registered.');
  }
  const registration = { handler, level, whileTyping };
  escapes.add(registration);
  listen();
  return () => {
    escapes.delete(registration);
    unlisten();
  };
}
