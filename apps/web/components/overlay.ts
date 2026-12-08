/**
 * The shared look of every overlay (tokens.md "Elevation" and "Motion"): popovers, pickers, menus,
 * tooltips and dialogs. Behavior (focus trap, `Esc`, focus return, dismissal) is Base UI's, inside
 * each component's own file; these are the classes they share so the layer looks the same everywhere.
 */

/**
 * Level 3 without a radius (tokens.md "Elevation"): `surface/overlay`, 1 px `border/strong`,
 * `shadow/overlay` (the token switches to the light shadow in light mode). Tooltips add `radius/6`,
 * dialogs `radius/12`.
 */
export const levelThree = 'border border-border-strong bg-surface-overlay shadow-overlay outline-none';

/**
 * The level-3 surface every popover, menu and picker shares (components.md): level 3 with
 * `radius/8`. Width and padding are the component's own.
 */
export const overlaySurface = `rounded-8 ${levelThree}`;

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
