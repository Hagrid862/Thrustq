# The look: Lurt

The web app is drawn with the UI library [Lurt](https://www.npmjs.com/package/@lurtia/lurt) (`@lurtia/lurt`, on Base UI). The library's theme is the source of the look; it is not the look of the Figma file any more. **Where this page and [tokens.md](tokens.md), [components.md](components.md) or [layout.md](layout.md) disagree about a color, corner, shadow, size or motion, this page wins.** What those pages say about contents, behavior, wording and keyboard use still holds. The native apps are not changed.

## Theme

| Part | Now |
| --- | --- |
| Colors | Our names (`surface/panel`, `text/secondary`, …) take their values from Lurt's theme (`apps/web/tokens/lurt-colors.ts`, `apps/web/app/globals.css`). The accent is Lurt's blue, not teal. Status, priority, label and avatar colors are ours. |
| Corners | Cards, menus, popovers and dialogs 24 px (`rounded-xl`); rows, group headers and items inside them 16 (`rounded-lg`), which is 24 less the 8 px around them; board cards 16; keycaps 6 (`rounded-xs`). Buttons, fields, chips and sidebar rows are pills (`rounded-control`). |
| Shadows | The two shell cards `shadow-soft-4`; what floats (menus, popovers, panels, bars, toasts) `shadow-soft-5`; dialogs `shadow-elevation-6`. No borders on cards. |
| Spacing | Tailwind's scale: 1 is 4 px (`p-2` is 8 px). It was 1 px per step. |
| Layers | `z-dropdown` 100, `z-sticky` 200, `z-modal` 400, `z-toast` 500. |
| Page | Header card 56 high, content card, 8 px gaps and margins; the content card has 8 px padding. Rows 40 (44 for touch). |

## Building a screen

- Use the app's own parts in `apps/web/components/` (`Button`, `IconButton`, `TextInput`, `DropdownMenu`, `Picker`, `Popover`, `ConfirmDialog`, `SidebarItem`, …). They wrap Lurt and add shortcuts, tooltips and offline reasons.
- An overlay Lurt has no component for takes `overlaySurface`, `modalSurface` and `scrimClass` from `components/overlay.ts`.
- A form in a dialog takes `formDialog` from the same file: 400 px in the middle, a bottom sheet on a phone. A dialog with a shape of its own adds `phoneSheet` for that.
- Pickers are all 312 px wide, as the calendar is. A date in a form is a `DateInput` (typed, or picked from a calendar), not the browser's own field.
- Join classes with `cx`. Use Lurt's `cn` only where a caller's class must win over the look it overlaps, as `Button` does.
- **Nothing appears or disappears abruptly.** Write `<Appear>{condition && <div className="motion-fold">…</div>}</Appear>` instead of `condition && <div>`. Take one of Lurt's classes:

| Class | For |
| --- | --- |
| `motion-fold` | A block that opens its height, clipped. One child. |
| `motion-reflow` | The same for something with a shadow: not clipped. |
| `motion-item` | Something in a row that opens its width. One child. |
| `motion-from-top`, `-right`, `-bottom`, `-left` | A bar or panel over the content. |
| `motion-pop`, `motion-dialog`, `motion-drawer-*`, `motion-backdrop` | Base UI popups, dialogs, drawers and their scrim. |
| `motion-state` | Hover, press and selection. |

  With reduced motion they only fade.

- Disabled menu items and picker options can be reached with the arrows and say why they are disabled.
- A picker opens on its current value, and `Tab` stays inside it until it closes.

## Kept as it was

The Markdown renderer, the editor, the board's drag and windowing, the timeline and the list's windowing are the app's own. They take the theme, not Lurt's components.

The renderer and the editor are drawn like Lurt's, without its components, which would lose issue links, `+++` sections, the pickers and the worker parsing:

- The editor is one field: the Write / Preview switch, the text and the host's buttons (`footer`) share one edge, 24 px corners.
- In a text, code, quotes and tables have no border (with forced colors, where fills are gone, they get one). What is filled takes `row`, and the page's surface inside a `+++` section, which is a tile that eases open.
- Reactions are Lurt's pills in its `TagGroup`.
- Comments, replies and updates come in, and fold away when deleted, with `lib/writing-motion.ts`.
