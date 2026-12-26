import { cx } from '../lib/cx';

/**
 * The shared look of every overlay (tokens.md "Elevation" and "Motion"): popovers, pickers, menus,
 * tooltips and dialogs. Behavior (focus trap, `Esc`, focus return, dismissal) is Base UI's, inside
 * each component's own file; these are the classes they share so the layer looks the same everywhere.
 */

/**
 * Level 3 without a radius (tokens.md "Elevation"): `surface/overlay` and `shadow/overlay`; no border is drawn
 * (the transparent one keeps an edge in forced colors). Inside it `border/default` is `border/overlay`, so
 * dividers still show on the lighter surface in dark. Tooltips add `radius/6`, dialogs `radius/12`.
 */
export const levelThree =
  'border border-transparent bg-surface-overlay shadow-overlay outline-none [--border-default:var(--border-overlay)] [--surface-hover:var(--surface-overlay-hover)]';

/**
 * The level-3 surface every popover, menu and picker shares (components.md): level 3 with
 * `radius/8`. Width and padding are the component's own.
 */
export const overlaySurface = `rounded-12 ${levelThree}`;

/**
 * Enter and exit of menus, pickers and popovers (tokens.md, Motion): opacity and scale .98 → 1,
 * 140 ms in with the menu easing, 100 ms out with ease-in. Transitions on Base UI's
 * `data-starting-style` / `data-ending-style`, never keyframes, so reduced motion keeps the fade only.
 */
export const overlayMotion =
  'origin-(--transform-origin) transition-[opacity,scale] duration-(--motion-menu-in) ease-(--motion-menu-in-easing) data-ending-style:duration-(--motion-menu-out) data-ending-style:ease-(--motion-menu-out-easing) data-starting-style:scale-98 data-starting-style:opacity-0 data-ending-style:scale-98 data-ending-style:opacity-0';

/**
 * Enter and exit of the modal overlays on the scrim (dialogs; later the command menu): opacity and
 * scale .98 → 1, 160 ms in, 100 ms out, with the command menu's easing. tokens.md gives dialogs no row
 * of their own; they share the command menu's, the other overlay on the scrim.
 */
export const modalMotion =
  'transition-[opacity,scale] duration-(--motion-command-in) ease-(--motion-command-easing) data-ending-style:duration-(--motion-command-out) data-starting-style:scale-98 data-starting-style:opacity-0 data-ending-style:scale-98 data-ending-style:opacity-0';

/**
 * `overlay/scrim` over the whole window, behind dialogs and the command menu. Decorative (Base UI
 * renders it `role="presentation"`); it fades linearly with the same timing as its overlay.
 */
export const scrimClass =
  'fixed inset-0 z-50 bg-overlay-scrim transition-opacity duration-(--motion-command-in) ease-(--motion-scrim-easing) data-ending-style:duration-(--motion-command-out) data-starting-style:opacity-0 data-ending-style:opacity-0';

/**
 * `picker/item` (components.md): the 32 px row of every list on `surface/overlay` (pickers and
 * menus), `radius/4`, `space/8` padding and gap, `type/body`. Hover `surface/overlay-hover`, pressed
 * `surface/overlay-pressed`. The highlighted row is that fill; while the keyboard drives (`keyboard:`, globals.css) it
 * adds a 1 px `accent/focus` inner outline, and forced colors always outline it. Disabled is `text/disabled`. A row never shrinks:
 * in a short window the list scrolls.
 */
export const overlayItemClass = cx(
  'group/item flex h-menu-item max-md:h-44 shrink-0 cursor-default select-none items-center gap-8 rounded-8 px-8 text-body text-text-primary outline-none',
  'not-data-disabled:hover:bg-surface-overlay-hover not-data-disabled:active:bg-surface-overlay-pressed',
  'data-highlighted:bg-surface-overlay-hover data-highlighted:-outline-offset-1',
  'keyboard:data-highlighted:outline-1 keyboard:data-highlighted:outline-accent-focus keyboard:data-highlighted:outline-solid',
  'forced-colors:data-highlighted:outline-1 forced-colors:data-highlighted:outline-solid',
  'data-disabled:text-text-disabled',
);

/**
 * The command menu's row (components.md): a `picker/item` at 36 px (`size/command-item`) instead of the menus' 32,
 * everything else the same.
 */
export const commandItemClass = overlayItemClass.replace('h-menu-item', 'h-command-item');

/**
 * Phone web (components.md, "Mobile navigation"): a picker opens as a floating bottom sheet, 8 px from the edges and
 * from the keyboard, `radius/12` on all four corners, level 3, on the scrim. Never edge to edge.
 */
export const sheetSurface = `fixed inset-x-8 bottom-8 z-50 flex max-h-[calc(100dvh-16px)] flex-col rounded-12 p-4 ${levelThree}`;

/** The sheet slides up from the bottom edge in 200 ms; reduced motion fades only (globals.css). */
export const sheetMotion =
  'transition-[translate,opacity] duration-(--motion-sidebar) ease-(--motion-sidebar-easing) data-ending-style:translate-y-full data-ending-style:opacity-0 data-starting-style:translate-y-full data-starting-style:opacity-0';
