/**
 * Keeping the keyboard somewhere useful when the thing that had focus goes away (WCAG 2.4.3): a removed row, a button
 * that is no longer needed. A browser drops focus on `body` then, and the next `Tab` starts from the top of the page.
 */

const overlays = '[role="dialog"], [role="alertdialog"], [role="menu"]';

/** How often to look again while a dialog or menu is still up, and for how long (a removal that waits for the server). */
const WAIT_MS = 50;
const MAX_WAITS = 1200;

/** Nowhere the person can use: `body`, a node that left the page, or a popup or a row (`inert`) on its way out. */
export function isFocusLost(): boolean {
  const active = document.activeElement;
  return (
    !active ||
    active === document.body ||
    !active.isConnected ||
    active.closest('[data-closed], [data-ending-style], [inert]') !== null
  );
}

/**
 * Whether a blur of something inside `from` means the person went elsewhere: to another part of the page, or to nothing
 * (a click on blank space). A menu or dialog still acts for what had focus, and a window that loses focus keeps it.
 * A node that React removes sends no blur, so what was held stays held for `restoreLostFocus`.
 */
export function hasMovedAway(
  event: { target: EventTarget | null; relatedTarget: EventTarget | null },
  from: Element,
): boolean {
  const next = event.relatedTarget as Element | null;
  if (!next) return document.activeElement !== event.target;
  return !next.closest(overlays) && !from.contains(next);
}

function isOverlayUp() {
  return Array.from(document.querySelectorAll(overlays)).some((element) => !element.closest('[hidden], [inert]'));
}

/**
 * Runs `restore` once no dialog or menu is left (a closing one still moves focus as it goes), and only if focus is lost
 * by then: where the person, or the popup, has put it somewhere, it stays.
 */
export function restoreLostFocus(restore: () => void) {
  let waits = 0;
  const attempt = () => {
    // The page may be gone by the time the timer fires (a test that ended).
    if (typeof document === 'undefined') return;
    if (isOverlayUp() && waits < MAX_WAITS) {
      waits += 1;
      setTimeout(attempt, WAIT_MS);
      return;
    }
    if (isFocusLost()) restore();
  };
  setTimeout(attempt);
}
