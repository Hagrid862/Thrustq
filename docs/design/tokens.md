# Design tokens

> Issue: [#14 Design tokens](https://github.com/Hagrid862/Thrustq/issues/14) · Figma: [Thrustq](https://www.figma.com/design/bCBodUacDyUvydVExG1ekZ/Thrustq), page "Design system", sections 02–05 and 07
>
> **Figma is the visual source; this doc is the written spec.** Names match the Figma variables (`Thrustq / colors`, `Thrustq / dimensions`) and text styles exactly. Contrast ratios are WCAG 2.x, computed by script on 2026-12-06 (new tokens on 2026-12-07).
>
> **The web app's colors, corners, shadows and motion now come from Lurt: [lurt.md](lurt.md) wins over this page.** The names below are still the ones the code uses.

## Colors

All colors are opaque except `overlay/scrim`, the one translucent color. Neutrals are slightly green-tinted so the teal feels at home.

### Surfaces and borders

Ratio column: against `surface/panel` (for borders: on panel / bg / raised).

| Token | Dark | Light | Usage |
| --- | --- | --- | --- |
| `surface/bg` | `#0B0D0D` (1.06) | `#F4F6F5` (1.09) | Canvas and the bare sidebar (level 0) |
| `surface/panel` | `#121515` | `#FFFFFF` | Header card and content card (level 1) |
| `surface/raised` | `#191D1D` (1.08) | `#FFFFFF` (1.00) | Board cards, inputs (level 2) |
| `surface/overlay` | `#1F2424` (1.17) | `#FFFFFF` (1.00) | Menus, pickers, command menu, toasts, dialogs (level 3) |
| `surface/hover` | `#1A1F1F` (1.10) | `#EEF1F0` (1.14) | Row and item hover |
| `surface/selected` | `#1E2826` (1.21) | `#E3F3EF` (1.15) | Keyboard-selected row, active sidebar item |
| `surface/group-header` | `#171B1B` (1.06) | `#F7F9F8` (1.06) | Status group header band in lists |
| `surface/segment-selected` | `#2A3130` (1.38) | `#E4E9E7` (1.23) | Selected segment fill in a segmented control. `text/primary` on it 11.48 / 14.59; inset focus ring on it 6.61 / 3.09 |
| `surface/overlay-hover` | `#252C2B` (1.10 vs overlay) | `#EEF1F0` (1.14) | Hover and keyboard-active item inside a level-3 surface (picker, menu, command menu). `surface/hover` is only 1.06:1 on the dark overlay, `surface/selected` 1.04:1. `text/tertiary` on it 4.56 / 4.64 |
| `surface/overlay-pressed` | `#2A3130` (1.18 vs overlay) | `#E8ECEA` (1.19) | Pressed item on a level-3 surface. Text on it is `text/secondary` (5.71 / 5.48), not tertiary (4.26 / 4.42). Light is one step lighter than `surface/segment-selected` so `label/green` keeps 3.01 |
| `surface/chip-hover` | `#232A29` | `#ECEFEE` | Filter chip hover fill (with a `border/strong` edge); also the list group header hover and the editable-cell outline. 1.16 against the chip default (`surface/raised`) in both modes; `text/tertiary` on it 4.69 / 4.55 |
| `surface/skeleton` | `#303837` (1.53) | `#D0D5D3` (1.49) | Skeleton bars on the panel (`skeleton/row`). Decorative placeholders, about 1.5:1 so they read as "loading" without a border token |
| `surface/column` | Lurt's inset | Lurt's hover | The fill of a board column ([lurt.md](lurt.md)) |
| `surface/card-hover` | Lurt's hover | Lurt's inset | A board card under the pointer, on its column |
| `border/default` | `#252B2B` (1.28 / 1.35 / 1.18) | `#D9DEDC` (1.36 / 1.25 / 1.36) | Card edges, dividers |
| `border/strong` | `#323939` (1.56 / 1.65 / 1.44) | `#CDD3D1` (1.52 / 1.40 / 1.52) | Overlay edges, keycaps, label chip borders |
| `border/input` | `#6B7573` (3.86 / 4.10 / 3.58) | `#878F8D` (3.31 / 3.05 / 3.31) | Input edges (needs 3:1). **Not on `surface/selected` or `surface/hover`** (drops to 2.89–3.19). |

### Overlay

| Token | Dark | Light | Usage |
| --- | --- | --- | --- |
| `overlay/scrim` | `#000000` at 50 % | `#101816` at 32 % | **The one non-opaque color.** The scrim behind the command menu and dialogs, over the whole window. It turns the dark panel into `#090A0A` and the light panel into `#B3B5B4`; the level-3 surface stands 1.26 / 2.06 above it (decorative, the `border/strong` edge and shadow still separate it). Clicking it closes the command menu; a dialog stays open (Cancel or `Esc`) |

### Text

Ratios: lowest over all 7 surfaces; on panel; on selected.

| Token | Dark | Light | Usage |
| --- | --- | --- | --- |
| `text/primary` | `#ECEFEE` (13.09; 15.87; 13.09) | `#141817` (15.63; 17.91; 15.63) | Titles, selected items, main content |
| `text/secondary` | `#A2ACAA` (6.50; 7.88; 6.50) | `#55605D` (5.70; 6.53; 5.70) | Default UI text, icons |
| `text/tertiary` | `#8A9491` (4.85; 5.88; 4.85) | `#646E6B` (4.60; 5.27; 4.60) | Metadata: issue IDs, dates, counts, "No priority" |
| `text/disabled` | `#525A58` (2.14; 2.59; 2.14) | `#B4BCB9` (1.69; 1.94; 1.69) | Disabled controls and empty priority bars only (exempt from contrast rules) |
| `avatar/text` | `#FFFFFF` | `#FFFFFF` | Initials on `avatar/*` (5.51 / 5.63 / 8.51) |

### Accent

| Token | Dark | Light | Usage |
| --- | --- | --- | --- |
| `danger/text` | `#F26D5B` (raised 5.76, panel 6.22, overlay 5.32, overlay hover 4.83, pressed 4.50) | `#C2331F` (5.55 on raised, panel and overlay; overlay hover 4.88, pressed 4.65) | The one semantic danger color for text and icons: input error edge and text (#34), destructive menu rows (`picker/item` `Tone=danger`), `button` `Type=danger-text`, the rollback toast icon. The filled `Type=danger` button uses `danger/button` instead. Dark keeps the hue of `priority/urgent`; light is darker (`#C2331F`) so text passes 4.5:1 on hover and pressed fills. Always with a message or a verb, never red alone |
| `danger/button` | `#C2331F` (white 5.55) | `#C2331F` (white 5.55) | Fill of the filled red `button` `Type=danger` (the destructive confirm in a dialog) |
| `danger/button-hover` | `#D03A28` (white 4.86) | `#A82A18` (white 6.98) | Danger button hover. Lighter in dark and darker in light, like the primary button |
| `danger/button-pressed` | `#A82A18` (white 6.98) | `#8E2213` (white 8.79) | Danger button pressed |
| `danger/on-button` | `#FFFFFF` | `#FFFFFF` | Label and icon on the danger button |
| `accent/text` | `#52DFC2` (lowest 9.15; panel 11.10) | `#0B7663` (lowest 4.84; panel 5.55) | Accent text and icons (active project, links) |
| `accent/button` | `#2CCDAE` (panel 9.14) | `#0B7663` (panel 5.55) | Primary button fill |
| `accent/on-button` | `#04120F` (9.51 on button) | `#FFFFFF` (5.55 on button) | Text and icons on the primary button |
| `accent/focus` | `#2CCDAE` (panel 9.14, selected 7.54, bg 9.70) | `#0E9479` (panel 3.80, selected 3.31, bg 3.50) | Focus ring, selected outline |
| `accent/button-hover` | `#52DFC2` (`accent/on-button` on it 11.55) | `#0B5D4F` (white on it 7.80) | Primary button hover |
| `accent/button-pressed` | `#16B394` (`accent/on-button` on it 7.20) | `#0A3F37` (white on it 11.80) | Primary button pressed |

**Ramp** (`accent/50`…`accent/950`), the same in both modes. Ratio on the dark panel / on white:

| 50 | 100 | 200 | 300 | 400 | 500 | 600 | 700 | 800 | 900 | 950 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `#E6FBF6` | `#C2F5EA` | `#8EECD8` | `#52DFC2` | `#2CCDAE` | `#16B394` | `#0E9479` | `#0B7663` | `#0B5D4F` | `#0A3F37` | `#06231F` |
| 17.04 / 1.08 | 15.34 / 1.20 | 13.24 / 1.39 | 11.10 / 1.65 | 9.14 / 2.01 | 6.92 / 2.65 | 4.84 / 3.80 | 3.31 / 5.55 | 2.35 / 7.80 | 1.56 / 11.80 | 1.11 / 16.56 |

**Rules**
- Use the semantic tokens (`accent/text`, `accent/button`, `accent/on-button`, `accent/focus`) in components, not ramp steps.
- Dark: accent text 300, primary button 400 with dark text, focus 400.
- Light: accent text 700, primary button 700 with white text, focus 600.
- **Never white text on 400–600** (2.0–3.8:1).
- Teal means selection, focus or primary action. **Never** for statuses, priorities or labels.

### Status, priority, label, avatar

Ratios on panel / selected / bg.

| Token | Dark | Light | Shape (see [icons.md](icons.md)) |
| --- | --- | --- | --- |
| `status/backlog` | `#78827F` (4.63 / 3.82 / 4.92) | `#7A8481` (3.86 / 3.37 / 3.55) | Dashed circle |
| `status/todo` | `#A2ACAA` (7.88 / 6.50 / 8.37) | `#55605D` (6.53 / 5.70 / 6.01) | Empty circle |
| `status/in-progress` | `#F0B544` (9.96 / 8.22 / 10.58) | `#B07A08` (3.73 / 3.25 / 3.43) | Half-filled circle |
| `status/in-review` | `#6C9EFF` (6.97 / 5.75 / 7.40) | `#336BDB` (4.92 / 4.30 / 4.53) | Three-quarter circle |
| `status/done` | `#9B87F5` (6.28 / 5.18 / 6.66) | `#7357E0` (5.04 / 4.40 / 4.64) | Filled circle with check |
| `status/canceled` | `#707A78` (4.15 / 3.42 / 4.40) | `#7A8481` (3.86 / 3.37 / 3.55) | Filled circle with × |
| `priority/urgent` | `#F26D5B` (6.22 / 5.13 / 6.60) | `#D03A28` (4.86 / 4.25 / 4.48) | Filled square with "!" |
| High, Medium, Low | `text/secondary` (filled bars), `text/disabled` (empty bars) | same | 3, 2, 1 filled bars of 3 |
| No priority | `text/tertiary` | same | Three short dashes |
| `label/red` | `#F26D5B` (6.22 / 5.13 / 6.60) | `#D03A28` (4.86 / 4.25 / 4.48) | Dot + label name |
| `label/blue` | `#6C9EFF` (6.97 / 5.75 / 7.40) | `#336BDB` (4.92 / 4.30 / 4.53) | Dot + label name |
| `label/purple` | `#B48CF2` (6.97 / 5.75 / 7.40) | `#8A4FD8` (5.01 / 4.37 / 4.62) | Dot + label name |
| `label/orange` | `#F59E4B` (8.63 / 7.12 / 9.16) | `#C46A12` (3.88 / 3.38 / 3.57) | Dot + label name |
| `label/green` | `#5CCB7A` (8.99 / 7.41 / 9.54) | `#2E9A4D` (3.59 / 3.14 / 3.31) | Dot + label name |
| `avatar/01` … `avatar/16` | see [Avatar palette](#avatar-palette) | same | Circle with initials |

- **Never color alone.** Every status has a shape, every priority has bars or a square, every label shows its name. Color only reinforces.
- Done is violet on purpose: "finished" never reads as "selected" or as the brand accent.
- Status and priority colors are for icons (3:1 rule), not body text.

### Avatar palette

16 predefined swatches, the same in both modes. Initials are always `avatar/text` (white). Ratio: white initials on the swatch (needs 4.5).

| Token | Value | Ratio | Token | Value | Ratio |
| --- | --- | --- | --- | --- | --- |
| `avatar/01` | `#3B6E8F` | 5.51 | `avatar/09` | `#8F3B8F` | 6.58 |
| `avatar/02` | `#8F5B3B` | 5.63 | `avatar/10` | `#126E7C` | 5.92 |
| `avatar/03` | `#5B3B8F` | 8.51 | `avatar/11` | `#A8541A` | 5.32 |
| `avatar/04` | `#8F3B5B` | 7.13 | `avatar/12` | `#566B2A` | 5.95 |
| `avatar/05` | `#3B7A4B` | 5.16 | `avatar/13` | `#1F66C1` | 5.63 |
| `avatar/06` | `#B03A3A` | 5.98 | `avatar/14` | `#B2367A` | 5.67 |
| `avatar/07` | `#3B4F9C` | 7.54 | `avatar/15` | `#56616F` | 6.30 |
| `avatar/08` | `#7A6A1F` | 5.37 | `avatar/16` | `#6B3A32` | 9.22 |

- **Assignment:** stable per user id, `avatar/(hash(user id) mod 16 + 1)`, zero-padded. The same person has the same color on every screen and device; it never depends on the list order, the name or the theme.
- Two people can share a swatch. The initials and the accessible name (the person's name) identify them, never the color alone.
- Some darker swatches are below 3:1 against the dark panel (lowest `avatar/16`, 1.99). The circle is decoration; the white initials carry the information and pass on every swatch.

## Typography

**Inter** on the web, **SF Pro** natively (same sizes and weights). Weights 400, 500, 600 only. Issue IDs use `font-variant-numeric: tabular-nums`. Inter Display (optical size) at 20 px and above.

| Text style | Size / line height | Weight | Tracking | Use |
| --- | --- | --- | --- | --- |
| `type/micro` | 11 / 16 | 500 | +1% (0.01em) | Keycaps, badges |
| `type/small` | 12 / 16 | 400 | 0 | Metadata, issue IDs, dates |
| `type/small-medium` | 12 / 16 | 500 | 0 | Chips, labels |
| `type/avatar-sm` | 9 / 12 | 500 | 0 | Initials in a 16 px avatar (picker items). 18 and 20 px avatars use `type/micro` |
| `type/body` | 13 / 20 | 400 | −0.5% | Rows, sidebar, menus |
| `type/body-medium` | 13 / 20 | 500 | −0.5% | Selected sidebar item, buttons, group headers |
| `type/reading` | 14 / 22 | 400 | −0.5% | Description, comments |
| `type/header-title` | 14 / 20 | 500 | −1% | Header breadcrumb, card titles |
| `type/section` | 18 / 26 | 600 | −1.2% | Section headings |
| `type/issue-title` | 24 / 32 | 600 | −1.8% | Issue title in the issue view |

`doc/*` text styles exist only for the Figma documentation page. Don't use them in the product.

## Spacing

4 px grid with 2 and 6 px half-steps for dense controls. Variables: `space/2`, `space/4`, `space/6`, `space/8`, `space/12`, `space/16`, `space/20`, `space/24`, `space/32`, `space/40`, `space/48`, `space/64`.

## Radii

**Concentric rule:** inner radius = outer radius − padding (a 12 px card with 6 px padding holds 6 px controls). No corner smoothing on the web.

| Token | Value | Use |
| --- | --- | --- |
| `radius/4` | 4 | Keycap |
| `radius/6` | 6 | Button, input, row highlight, group header, chip |
| `radius/8` | 8 | Menu, popover, board card |
| `radius/12` | 12 | Header card, content card, dialog, command menu |
| `radius/full` | 999 | Avatar, badge, pill |

## Sizes

| Element | Size | Token |
| --- | --- | --- |
| Header (header card) | 44 high | `size/header` |
| Issue row | 36 high | `size/row` |
| Status group header | 32 high | — |
| Sidebar item | 28 high | `size/sidebar-item` |
| Sidebar | 240 wide (200–320) | `size/sidebar` |
| ID column | 56 wide | `size/col-id` |
| Date column | 64 wide, right-aligned | `size/col-date` |
| Button / small button | 28 / 24 | `size/button` / `size/button-sm` |
| Input | 32 | `size/input` |
| Menu, picker and command-menu item (picker) | 32 | `size/menu-item` |
| Command menu | input 48, items 36, width 640 | `size/command-input`, `size/command-item` (width has no variable) |
| Label chip / keycap / badge | 20 / 18 / 18 | — |
| Filter chip (filter bar) | 24 | — |
| Filter bar (top row of the list card, when filters are set) | 36 | `size/filter-bar` |
| Toast | min 40 high, 360 wide | — |
| Icons | 16 (default), 14 (chips, status in rows), 20 (large buttons) | — |
| Avatar | 18 in rows, 24 on board cards, 20 in the sidebar, 16 in picker items (initials `type/avatar-sm`) | — |

Sizes marked "—" have no Figma variable yet. Add one before a second component needs the same value.

## Elevation

Four opaque levels. **Level 3 casts the strong shadow**; the command menu and dialogs also dim the window with `overlay/scrim`. In light mode, level-1 cards also get a very soft shadow so they separate from the canvas (panel vs bg is only 1.09:1). Dark mode has no card shadow.

| Level | Surface | Edge | Used for |
| --- | --- | --- | --- |
| 0 | `surface/bg` | — | Canvas, bare sidebar |
| 1 | `surface/panel` | `border/default`; light mode also `shadow/card-light` | Header card, content card |
| 2 | `surface/raised` | `border/default` in both modes (inputs: `border/input`) | Board cards, inputs |
| 3 | `surface/overlay` | `border/strong` + level-3 shadow | Menus, pickers, command menu, toasts, dialogs, the overlay sidebar (768–1023 and peek) |

| Shadow | Dark | Light | Figma |
| --- | --- | --- | --- |
| `shadow/card-light` (level 1) | none | `0 1px 2px rgba(16, 24, 22, 0.06)` | Effect style `shadow/card-light`: drop shadow y 1, blur radius 2.35, 6 % `#101816`. **Verified in Figma** on Shell C light (header card `1:2103`, content card `1:2119`). |
| Level 3 | `0 8px 24px rgba(0, 0, 0, .5)` | `0 8px 24px rgba(16, 24, 22, .12)` | Effect styles `shadow/overlay` (dark) and `shadow/overlay-light`. Figma effect styles don't follow variable modes, so Light instances override the style (blur radius 28.24 = CSS 24 px) |

## Motion

Short and functional: things appear fast, nothing bounces, optimistic changes never slide. **The UI responds in under 100 ms** (success criterion 7). Animations never block input; core actions show no spinner.

| Interaction | Duration | Easing | Properties |
| --- | --- | --- | --- |
| Hover | 0 ms in, 120 ms out | linear | background |
| Menus, pickers, popovers | 140 ms in, 100 ms out | `cubic-bezier(.16, 1, .3, 1)` in, ease-in out | opacity, scale .98 → 1 |
| Command menu | 160 ms in, 100 ms out | `cubic-bezier(.16, 1, .3, 1)` | opacity, scale .98 → 1 |
| Scrim (command menu, dialogs) | the same timing as its overlay | linear | opacity |
| Sidebar collapse / peek | 200 ms | `cubic-bezier(.2, .8, .2, 1)` | width / transform |
| Toast | 200 ms in, 150 ms out; shown 4 s (6 s with an action), at most 3, bottom-right | `cubic-bezier(.16, 1, .3, 1)` | opacity, translateY 8 → 0 |
| Tooltip | after 400 ms on hover, at once on keyboard focus | — | opacity |
| Group chevron (collapse / expand) | 120 ms | `cubic-bezier(.16, 1, .3, 1)` | rotate 0° ↔ 90°; rows appear without sliding |
| Skeleton rows | shimmer sweep 1.4 s, linear, looping | linear | highlight position over the bars |
| Optimistic change (status, assignee…) | 120 ms cross-fade | linear | opacity |
| Page change, list to issue | none (instant) | — | — |
| **Reduced motion** | same durations; skeleton shimmer off (static) | — | **opacity only** (`prefers-reduced-motion`, Reduce Motion) |

## Focus and selection

| State | Treatment |
| --- | --- |
| Focus (`:focus-visible`) | 2 px `accent/focus` outline. Offset 2 px on controls, −2 px (inset) on rows and segments so the parent doesn't clip it. In Figma: a `focus-ring` layer with a 2 px `accent/focus` stroke. |
| Selected or active (rows, board cards, picker, menu and command items, sidebar items) | `surface/selected` (menu items: `surface/overlay-hover`) + a **1 px `accent/focus` inner outline** that is the element's own border, so it follows its radius. No straight side bars, except the 2 px bar on rows and cards marked for bulk edit. Thinner than the focus ring. |
| Hover | `surface/hover`. |

## Changelog

| Date | Change | Why |
| --- | --- | --- |
| 2026-12-06 | `text/tertiary` dark `#838D8A` → `#8A9491` | Was 4.43 on `surface/selected`; now 4.85 |
| 2026-12-06 | `status/canceled` dark `#5E6866` → `#707A78` | Was 2.63 on selected; now 3.42 |
| 2026-12-06 | `border/default` light `#E1E5E4` → `#D9DEDC` | Card edges now read on the canvas (1.25 on bg). Light `surface/bg` unchanged, because darkening it would hide hover and the selected sidebar item. |
| 2026-12-06 | New `border/input` (dark `#6B7573`, light `#878F8D`) | `border/strong` was only 1.52–1.56 as an input edge; inputs need 3:1 |
| 2026-12-06 | New `size/col-id` (56) and `size/col-date` (64) | Real column system for the issue row |
| 2026-12-06 | New `shadow/card-light` (light mode only) on level-1 cards; the rule "only level 3 casts a shadow" is replaced | Light cards relied on the border alone (panel vs bg 1.09:1). Owner decision. |
| 2026-12-06 | New `space/40` and `space/64` (variables) | The Figma spacing section showed 64; the scale is now complete |
| 2026-12-06 | `sidebar/item` became a component set with a `Selected` variant; `list/issue-row` gained an `Assignee` boolean | See [components.md](components.md) |
| 2026-12-06 | New `size/button` (28), `size/button-sm` (24), `size/filter-bar` (36) | Bound in the `button` and `filter/bar` sets (#33) |
| 2026-12-06 | New `accent/button-hover` (dark `#52DFC2`, light `#0B5D4F`) and `accent/button-pressed` (dark `#16B394`, light `#0A3F37`) | Primary button states (#33) |
| 2026-12-06 | New `surface/segment-selected` (dark `#2A3130`, light `#E4E9E7`) | In light mode the selected segment had no visible fill (`surface/raised` = panel). Light `#DFE4E2` was tried first but put the inset focus ring at 2.95:1. |
| 2026-12-06 | New `surface/chip-hover` (dark `#232A29`, light `#ECEFEE`) | Chip hover was almost identical to default in dark mode |
| 2026-12-06 | Overlay sidebar (768–1023, peek) is level 3 | Was drawn as `surface/raised` + shadow, which broke the elevation rule |
| 2026-12-06 | New `size/input` (32) and `size/menu-item` (32) | Bound in `input` and `picker/item` (#34) |
| 2026-12-06 | New `danger/text` (dark `#F26D5B`, light `#D03A28`) | Error edge and message on inputs. No semantic error color existed; status and priority colors are for icons |
| 2026-12-06 | New `surface/overlay-hover` (dark `#252C2B`, light `#EEF1F0`) and `surface/overlay-pressed` (dark `#2A3130`, light `#E8ECEA`) | On the dark overlay `surface/hover` was 1.06:1 and `surface/selected` 1.04:1, i.e. invisible, and darker than the menu. `#252C2B` is the darkest value reaching 1.10 with `text/tertiary` still at 4.56. Light pressed was `#E4E9E7` first, which dropped `label/green` to 2.93 |
| 2026-12-06 | New effect styles `shadow/overlay` and `shadow/overlay-light` | Level-3 shadow had no Figma style |
| 2026-12-06 | New text style `type/avatar-sm` (9 / 12, 500) | Initials in the 16 px avatars of the assignee picker filled the whole circle at 11 px (69 %); 9 px is 56 % |
| 2026-12-06 | Light `danger/text` `#D03A28` → `#C2331F` | The destructive menu item ("Remove Ana") on `surface/overlay-hover` and `surface/overlay-pressed` was 4.28 and 4.08 (needs 4.5 for text). Now 4.88 and 4.65; on white 5.55. Dark unchanged (4.83 / 4.50) |
| 2026-12-06 | New `size/command-item` (36) and `size/command-input` (48) | Command menu rows and input (#35) |
| 2026-12-07 | `danger/text` confirmed as the single danger color, light `#C2331F` | Owner decision. This also changes the #34 input error edge and message (light only, now 5.55:1 instead of 4.86). Destructive rows and buttons became variants (`picker/item` `Destructive`, `button` `Type=danger` / `danger-text`) instead of color overrides |
| 2026-12-07 | New `danger/button` (`#C2331F`), `danger/button-hover` (dark `#D03A28`, light `#A82A18`), `danger/button-pressed` (dark `#A82A18`, light `#8E2213`), `danger/on-button` (`#FFFFFF`) | Owner decision: `button` `Type=danger` is a filled red button (all five states, both sizes), not red text on a bordered button. White on every fill ≥ 4.86 |
| 2026-12-07 | New `overlay/scrim` (dark black 50 %, light `#101816` 32 %) | Scrim behind the command menu and dialogs (owner decision). The only non-opaque color |
| 2026-12-07 | New `surface/skeleton` (dark `#303837`, light `#D0D5D3`) | Skeleton bars were `surface/hover` (1.10 / 1.14) and too faint; now about 1.5:1 on the panel (1.53 / 1.49). Owner decision |
| 2026-12-07 | Elevation table: level 2 keeps the `border/default` edge in both modes | Owner decision: the faint edge on dark board cards stays; the table said "none (dark)" |
| 2026-12-07 | `picker/item`: `Destructive` (false, true) renamed to `Tone` (default, danger); `Destructive icon` renamed to `Danger icon` | A named variant instead of a boolean-looking flag. See [components.md](components.md) |
| 2026-12-07 | `avatar/1`–`avatar/3` renamed to `avatar/01`–`avatar/03`; new `avatar/04`–`avatar/16`; `avatar` became a set with a `Color` variant | Owner decision (#19): 16 colors assigned per user id. With three, Dan Ruiz and Ana had the same color |
