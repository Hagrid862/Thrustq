import { cx } from '../lib/cx';

/**
 * The shared look of the overlays that Lurt has no component for: the dialogs of the app's own forms, the editor's
 * suggestions, the command menu, the panels. Popovers, menus, pickers, tooltips and confirmations are Lurt's components
 * (`popover`, `menu`, `picker`, `tooltip`, `confirm-dialog`); these classes are the same surface, corners, shadows and
 * motion. Behavior (focus trap, `Esc`, focus return, dismissal) is Base UI's.
 */

/** A floating surface without its corners: panels at the edge of the page, bars over the content. */
export const levelThree =
  'bg-surface-overlay text-text-primary shadow-soft-5 outline-hidden forced-colors:outline-1 forced-colors:outline-[CanvasText] forced-colors:outline-solid';

/** What stands at an anchor, a popover or a list of suggestions: 24 px corners. Width and padding are the component's own. */
export const overlaySurface = `rounded-xl ${levelThree}`;

/**
 * A dialog on the scrim: the surface, its shadow, and how it comes and goes. Add the place, the width and `rounded-xl`.
 * `starting:` repeats where `motion-dialog` starts from: Base UI gives a dialog that is mounted already open (create
 * issue, the command menu) no `data-starting-style`, and it would be there at once.
 */
export const modalSurface =
  'bg-surface-overlay text-text-primary shadow-elevation-6 outline-hidden motion-dialog starting:transform-[translateY(8px)_scale(0.96)] starting:opacity-0 forced-colors:outline-1 forced-colors:outline-[CanvasText] forced-colors:outline-solid';

/**
 * A dialog on a phone (#447): a sheet from the bottom edge, 8 px from the sides and the keyboard (`interactiveWidget` in
 * the layout resizes the page), sliding up instead of scaling; with reduced motion it only fades. Add it after the
 * dialog's own place and width.
 */
export const phoneSheet = cx(
  'max-md:inset-x-2 max-md:top-auto max-md:bottom-2 max-md:max-h-[calc(100dvh-16px)] max-md:w-auto max-md:max-w-none max-md:translate-x-0 max-md:translate-y-0',
  'motion-safe:max-md:transition-[translate,transform,opacity] motion-safe:max-md:data-ending-style:transform-none motion-safe:max-md:data-ending-style:translate-y-full motion-safe:max-md:data-starting-style:transform-none motion-safe:max-md:data-starting-style:translate-y-full motion-safe:max-md:starting:transform-none motion-safe:max-md:starting:translate-y-full',
);

/**
 * A form dialog: in the middle, 400 wide with 24 px padding, scrolling when the window is lower than it; a sheet on a
 * phone. A wider form says its own width.
 */
export const formDialog = cx(
  modalSurface,
  'fixed top-1/2 left-1/2 z-modal w-100 max-w-[calc(100vw-var(--space-16))] max-h-[calc(100dvh-var(--space-32))] -translate-1/2 overflow-y-auto rounded-xl p-6 wrap-anywhere',
  phoneSheet,
);

/** The page behind a dialog, a drawer or the command menu, dimmed. Decorative (Base UI renders it `role="presentation"`). */
export const scrimClass = 'fixed inset-0 z-modal bg-overlay-scrim motion-backdrop starting:opacity-0';

/**
 * One row of a list on an overlay, as in Lurt's menus and pickers: 40 px, 16 px corners inside the 24 px ones. The
 * active row is filled, and while the keyboard moves it (the pointer is not over it) it has a ring too, so it never
 * depends on the tint alone.
 */
export const overlayItemClass = cx(
  'group/item relative flex min-h-menu-item max-md:min-h-11 shrink-0 cursor-pointer select-none items-center gap-2.5 rounded-lg px-3.5 py-1.5 text-body-md text-text-primary outline-hidden motion-state',
  'not-data-disabled:hover:bg-surface-overlay-hover not-data-disabled:active:bg-surface-overlay-pressed',
  'data-highlighted:bg-surface-overlay-hover data-highlighted:not-hover:inset-ring-1 data-highlighted:not-hover:inset-ring-accent-focus',
  'data-disabled:cursor-not-allowed data-disabled:text-text-disabled',
);
