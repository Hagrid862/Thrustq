# Design tokens

> Issue: [#14 Design tokens](https://github.com/Hagrid862/Thrustq/issues/14) · Figma: [Thrustq](https://www.figma.com/design/bCBodUacDyUvydVExG1ekZ/Thrustq), page "Design system", sections 02–05 and 07
>
> **Figma is the visual source; this doc is the written spec.** Names match the Figma variables (`Thrustq / colors`, `Thrustq / dimensions`) and text styles exactly. Contrast ratios are WCAG 2.x, computed by script from `apps/web/tokens/{light,dark}.json` (recomputed 2026-12-25).
>
> **The Figma file has not been updated** for the lighter redesign of 2026-12-25 (surface and border values, the four shadows, the neutral selection). Until it is, this doc and the token JSON are right where they differ from Figma.

## Colors

All colors are opaque except `overlay/scrim`, the one translucent color (shadows are not color tokens, see [Elevation](#elevation)). Neutrals are close to pure grey, with a trace of green. Surface and hover fills carry no teal; the one tinted fill is `surface/marked`.

### Surfaces and borders

Ratio column: against `surface/panel` (for borders: on panel / bg / raised).

| Token | Dark | Light | Usage |
| --- | --- | --- | --- |
| `surface/bg` | `#0A0B0B` (1.08) | `#F4F5F5` (1.09) | Canvas and the bare sidebar (level 0) |
| `surface/panel` | `#131515` | `#FFFFFF` | Header card and content card (level 1) |
| `surface/raised` | `#1A1D1D` (1.08) | `#FFFFFF` (1.00) | Board cards, boxed sections, inputs, chips (level 2) |
| `surface/overlay` | `#202323` (1.16) | `#FFFFFF` (1.00) | Menus, pickers, command menu, toasts, dialogs (level 3) |
| `surface/hover` | `#1C1F1F` (1.10) | `#F2F3F3` (1.11) | Row and item hover, the segmented control's track |
| `surface/selected` | `#232727` (1.21) | `#ECEEEE` (1.16) | Keyboard-selected board cards, on or open controls, mention chip. Neutral |
| `surface/marked` | `#152B27` (1.23) | `#E8F5F2` (1.12) | Rows marked for bulk edit: the one tinted fill, together with the row's checked checkbox. `text/tertiary` on it 4.78 / 4.71 |
| `surface/group-header` | `#171A1A` (1.05) | `#F8F9F9` (1.05) | Status group header band in lists |
| `surface/segment-selected` | `#2E3232` (1.41) | `#FFFFFF` (1.00) | The raised selected segment on the `surface/hover` track (with `shadow/control`). `text/primary` on it 11.21 / 17.91; inset focus ring on it 6.46 / 3.80 |
| `surface/overlay-hover` | `#262A2A` (1.09 vs overlay) | `#F0F1F1` (1.13) | Hover and keyboard-active item inside a level-3 surface (picker, menu, command menu). `surface/hover` and `surface/selected` are only 1.05:1 on the dark overlay. `text/tertiary` on it 4.65 / 4.66 |
| `surface/overlay-pressed` | `#2A2E2E` (1.15 vs overlay) | `#E9EBEB` (1.20) | Pressed fill: items on a level-3 surface, secondary and text buttons. Text on it is `text/secondary` (5.90 / 5.45), not tertiary (4.40 / 4.40). `label/green` on it 3.00 in light |
| `surface/control` | `rgb(255 255 255 / 7%)` | `#FFFFFF` | Resting fill of secondary buttons and other controls with `shadow/control` |
| `surface/control-hover` | `rgb(255 255 255 / 11%)` | `rgb(20 24 23 / 6%)` | Their hover (and a secondary button's pressed fill, without the shadow): translucent, so it lightens in dark and darkens in light on any surface |
| `surface/field` | `#1A1D1D` | `#FFFFFF` | The opaque fill of text fields (input, textarea, composer), the same as `surface/raised`, so a field never looks disabled; the edge is 1 px of `border/input` all round |
| `surface/knob` | `#FFFFFF` | `#FFFFFF` | The knob of a toggle that is off, on its `border/input` track |
| `surface/chip` | `text/primary` at 7 % | `text/primary` at 7 % | The one chip fill: label, filter, count and reaction chips, keycaps. Also the fill of disabled buttons and fields, which keep an edge. No border and no shadow |
| `surface/chip-button-hover` | `text/primary` at 12 % | `text/primary` at 12 % | Hover fill of chips that are buttons: filter, "+n", "+ Filter", reaction and Display property chips. Stronger than the resting `surface/chip`; `text/primary` and `text/secondary` on it stay at 4.5:1 |
| `surface/chip-hover` | `#252929` | `#EEEFEF` | Hover fill of list group headers, editable cells and issue properties. 1.15 against `surface/raised` in both modes; `text/tertiary` on it 4.71 / 4.57 |
| `surface/skeleton` | `#313636` (1.49) | `#D5D8D8` (1.43) | Skeleton bars on the panel (`skeleton/row`). Decorative placeholders, about 1.5:1 so they read as "loading" without a border token |
| `border/default` | `#1F2222` (1.14 / 1.23 / 1.06) | `#E8EAEA` (1.21 / 1.11 / 1.21) | Dividers and chip-label edges. Very faint on purpose; card edges come from the shadows |
| `border/overlay` | `#2C3131` | `#E8EAEA` | `border/default` inside level 3 (menus, sheets, dialogs), where the dark surface is lighter |
| `border/strong` | `#2A2E2E` (1.33 / 1.43 / 1.24) | `#DCDFDF` (1.34 / 1.23 / 1.34) | Keycaps, dashed slots and "+ Filter", quote bar. Faint, decorative |
| `border/input` | `#666E6C` (3.50 / 3.76 / 3.24) | `#878F8D` (3.31 / 3.03 / 3.31) | Input and checkbox edges (needs 3:1). **Not on `surface/selected` or `surface/hover`** (2.84 and 2.98 in light). |

### Overlay

| Token | Dark | Light | Usage |
| --- | --- | --- | --- |
| `overlay/scrim` | `#000000` at 50 % | `#101816` at 32 % | **The one non-opaque color.** The scrim behind the command menu and dialogs, over the whole window. It turns the dark panel into `#0A0A0A` and the light panel into `#B3B5B4`; the level-3 surface stands 1.25 / 2.06 above it (decorative, the shadow separates it). Clicking it closes the command menu; a dialog stays open (Cancel or `Esc`) |

### Text

Ratios: lowest over all 7 surfaces; on panel; on selected.

| Token | Dark | Light | Usage |
| --- | --- | --- | --- |
| `text/primary` | `#ECEFEE` (13.05; 15.84; 13.05) | `#141817` (15.37; 17.91; 15.37) | Titles, selected items, main content |
| `text/secondary` | `#A2ACAA` (6.48; 7.87; 6.48) | `#55605D` (5.60; 6.53; 5.60) | Default UI text, icons |
| `text/tertiary` | `#8A9491` (4.84; 5.87; 4.84) | `#646E6B` (4.53; 5.27; 4.53) | Metadata: issue IDs, dates, counts, "No priority" |
| `text/disabled` | `#525A58` (2.13; 2.59; 2.13) | `#B4BCB9` (1.66; 1.94; 1.66) | Disabled controls and empty priority bars only (exempt from contrast rules) |
| `avatar/text` | `#FFFFFF` | `#FFFFFF` | Initials on `avatar/*` (5.51 / 5.63 / 8.51) |

### Accent

| Token | Dark | Light | Usage |
| --- | --- | --- | --- |
| `danger/text` | `#F26D5B` (raised 5.75, panel 6.21, overlay 5.36, overlay hover 4.92, pressed 4.65) | `#C2331F` (5.55 on raised, panel and overlay; overlay hover 4.90, pressed 4.63) | The one semantic danger color for text and icons: input error edge and text (#34), destructive menu rows (`picker/item` `Tone=danger`), `button` `Type=danger-text`, the rollback toast icon. The filled `Type=danger` button uses `danger/button` instead. Dark keeps the hue of `priority/urgent`; light is darker (`#C2331F`) so text passes 4.5:1 on hover and pressed fills. Always with a message or a verb, never red alone |
| `danger/button` | `#C2331F` (white 5.55) | `#C2331F` (white 5.55) | Fill of the filled red `button` `Type=danger` (the destructive confirm in a dialog) |
| `danger/button-hover` | `#D03A28` (white 4.86) | `#A82A18` (white 6.98) | Danger button hover. Lighter in dark and darker in light, like the primary button |
| `danger/button-pressed` | `#A82A18` (white 6.98) | `#8E2213` (white 8.79) | Danger button pressed |
| `danger/on-button` | `#FFFFFF` | `#FFFFFF` | Label and icon on the danger button |
| `accent/text` | `#52DFC2` (lowest 9.13; panel 11.08) | `#0A6F5D` (lowest 5.23; panel 6.10) | Accent text and icons (selected sidebar item's icon, on toggles, links) |
| `accent/button` | `#2CCDAE` (panel 9.12) | `#0B7663` (panel 5.55) | Primary button fill |
| `accent/on-button` | `#04120F` (9.51 on button) | `#FFFFFF` (5.55 on button) | Text and icons on the primary button |
| `accent/focus` | `#2CCDAE` (panel 9.12, selected 7.51, bg 9.81) | `#0E9479` (panel 3.80, selected 3.26, bg 3.48) | Focus ring, keyboard selection outline, unread dots and insertion lines |
| `accent/button-hover` | `#52DFC2` (`accent/on-button` on it 11.55) | `#0B5D4F` (white on it 7.80) | Primary button hover |
| `accent/button-pressed` | `#16B394` (`accent/on-button` on it 7.20) | `#0A3F37` (white on it 11.80) | Primary button pressed |

**Ramp** (`accent/50`…`accent/950`), the same in both modes. Ratio on the dark panel / on white:

| 50 | 100 | 200 | 300 | 400 | 500 | 600 | 700 | 800 | 900 | 950 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `#E6FBF6` | `#C2F5EA` | `#8EECD8` | `#52DFC2` | `#2CCDAE` | `#16B394` | `#0E9479` | `#0B7663` | `#0B5D4F` | `#0A3F37` | `#06231F` |
| 17.01 / 1.08 | 15.31 / 1.20 | 13.21 / 1.39 | 11.08 / 1.65 | 9.12 / 2.01 | 6.90 / 2.65 | 4.83 / 3.80 | 3.30 / 5.55 | 2.35 / 7.80 | 1.55 / 11.80 | 1.11 / 16.56 |

**Rules**
- One spacing inside surfaces: 16 px (dialogs, boxed sections, page content).
- One set of tabs: link tabs and `segmented/control` share a `surface/hover` track with the chosen item raised on it (`components/tabs.ts`).
- Lists and tables have no row dividers; the hover fill and spacing separate the rows. Dividers stay between menu sections and in charts and written content.
- Use the semantic tokens (`accent/text`, `accent/button`, `accent/on-button`, `accent/focus`) in components, not ramp steps.
- Dark: accent text 300, primary button 400 with dark text, focus 400.
- Light: accent text 700, primary button 700 with white text, focus 600.
- **Never white text on 400–600** (2.0–3.8:1).
- Teal means selection, focus or primary action. **Never** for statuses, priorities or labels.
- Teal is **never the fill of an area** and never a glow or a decorative border ([Elevation](#elevation)).

### Status, priority, label, avatar

Ratios on panel / selected / bg.

| Token | Dark | Light | Shape (see [icons.md](icons.md)) |
| --- | --- | --- | --- |
| `status/backlog` | `#78827F` (4.62 / 3.81 / 4.97) | `#7A8481` (3.86 / 3.31 / 3.53) | Dashed circle |
| `status/todo` | `#A2ACAA` (7.87 / 6.48 / 8.46) | `#55605D` (6.53 / 5.60 / 5.98) | Empty circle |
| `status/in-progress` | `#F0B544` (9.95 / 8.19 / 10.70) | `#B07A08` (3.73 / 3.20 / 3.41) | Half-filled circle |
| `status/in-review` | `#6C9EFF` (6.96 / 5.73 / 7.48) | `#336BDB` (4.92 / 4.23 / 4.51) | Three-quarter circle |
| `status/done` | `#9B87F5` (6.26 / 5.16 / 6.74) | `#7357E0` (5.04 / 4.33 / 4.61) | Filled circle with check |
| `status/canceled` | `#707A78` (4.14 / 3.41 / 4.45) | `#7A8481` (3.86 / 3.31 / 3.53) | Filled circle with × |
| `priority/urgent` | `#F26D5B` (6.21 / 5.11 / 6.68) | `#D03A28` (4.86 / 4.18 / 4.45) | Filled square with "!" |
| High, Medium, Low | `text/secondary` (filled bars), `text/disabled` (empty bars) | same | 3, 2, 1 filled bars of 3 |
| No priority | `text/tertiary` | same | Three short dashes |
| `label/red` | `#F26D5B` (6.21 / 5.11 / 6.68) | `#D03A28` (4.86 / 4.18 / 4.45) | Dot + label name |
| `label/blue` | `#6C9EFF` (6.96 / 5.73 / 7.48) | `#336BDB` (4.92 / 4.23 / 4.51) | Dot + label name |
| `label/purple` | `#B48CF2` (6.96 / 5.73 / 7.48) | `#8A4FD8` (5.01 / 4.30 / 4.59) | Dot + label name |
| `label/orange` | `#F59E4B` (8.62 / 7.10 / 9.27) | `#C46A12` (3.88 / 3.33 / 3.55) | Dot + label name |
| `label/green` | `#5CCB7A` (8.97 / 7.39 / 9.65) | `#2E9A4D` (3.59 / 3.08 / 3.29) | Dot + label name |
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
| `type/avatar-sm` | 9 / 12 | 500 | 0 | Initials in 18 and 20 px avatars. 16 px avatars use 8 px and 14 px ones 7 px, with no leading |
| `type/body` | 13 / 20 | 400 | −0.5% | Rows, sidebar, menus |
| `type/body-medium` | 13 / 20 | 500 | −0.5% | Selected sidebar item, buttons, group headers |
| `type/reading` | 14 / 22 | 400 | −0.5% | Description, comments |
| `type/header-title` | 14 / 20 | 500 | −1% | Header breadcrumb, card titles |
| `type/section` | 18 / 26 | 600 | −1.2% | Section headings |
| `type/issue-title` | 24 / 32 | 600 | −1.8% | Issue title in the issue view |
| `type/heading-1` | 20 / 28 | 600 | −1.4% | `#` in rendered Markdown |
| `type/heading-2` | 17 / 24 | 600 | −1% | `##` in rendered Markdown |
| `type/heading-3` | 15 / 22 | 600 | −0.8% | `###` in rendered Markdown; deeper levels are `type/body-medium`, `text/secondary` |

`doc/*` text styles exist only for the Figma documentation page. Don't use them in the product.

## Spacing

4 px grid with 2 and 6 px half-steps for dense controls. Variables: `space/2`, `space/4`, `space/6`, `space/8`, `space/12`, `space/16`, `space/20`, `space/24`, `space/32`, `space/40`, `space/48`, `space/64`.

## Radii

**Concentric rule:** inner radius = outer radius − padding (a 12 px menu with 4 px padding holds 8 px items). No corner smoothing on the web.

| Token | Value | Use |
| --- | --- | --- |
| `radius/4` | 4 | Keycap, checkbox, the focus ring of a link in text |
| `radius/6` | 6 | A segment inside a tab track |
| `radius/8` | 8 | Controls and rows: button, input, select, tab track, menu item, list row, group header, sidebar item, tooltip |
| `radius/12` | 12 | Surfaces: header and content cards, board card, boxed section, menu, popover, picker, toast, dialog, command menu |
| `radius/full` | 999 | Chips, avatar, badge |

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
| Avatar | 18 in rows, 20 in the sidebar, 16 in picker items (initials `type/avatar-sm`; 8 px at 16) | — |

Sizes marked "—" have no Figma variable yet. Add one before a second component needs the same value.

## Elevation

Four opaque levels, told apart by **shadows** more than by borders. In dark they are drop shadows only, with no light ring or inset highlight, so a surface stands out by its fill. No shadow has a 1 px ring, in either mode.

| Level | Surface | Shadow | Used for |
| --- | --- | --- | --- |
| 0 | `surface/bg` | — | Canvas, bare sidebar |
| 1 | `surface/panel` | `shadow/card` | Header card, content card, filters panel, `auth/brand-panel` |
| 2 | `surface/raised` | `shadow/card` (board cards: `shadow/control`, which has no ring in either mode); `shadow/raised` while a clickable card is hovered. Board cards add a faint wash of their priority color from the top left | Board cards, boxed sections (inputs keep their `border/input` line) |
| 3 | `surface/overlay` | `shadow/overlay` | Menus, pickers, command menu, toasts, dialogs, floating bars, the overlay sidebar (768–1023 and peek) |

`shadow/control` is for small controls that sit on any level: secondary buttons, filter chips, the selected segment, the selected sidebar item. The command menu and dialogs also dim the window with `overlay/scrim`. Below 768 px the header and content cards are full bleed, with no radius or shadow. It is a soft shadow with no 1 px ring: a ring laid over a grey track or fill mixed into a muddy edge.

| Shadow | Dark | Light |
| --- | --- | --- |
| `shadow/card` | `0 1px 3px rgb(0 0 0 / 50%), 0 4px 12px rgb(0 0 0 / 35%)` | `0 0 2px rgb(16 24 22 / 12%), 0 1px 3px rgb(16 24 22 / 8%), 0 4px 12px rgb(16 24 22 / 5%)` |
| `shadow/raised` | `0 2px 6px rgb(0 0 0 / 50%), 0 10px 24px rgb(0 0 0 / 55%)` | `0 0 3px rgb(16 24 22 / 14%), 0 2px 4px rgb(16 24 22 / 6%), 0 8px 20px rgb(16 24 22 / 9%)` |
| `shadow/control` | `0 1px 3px rgb(0 0 0 / 55%)` | `0 0 2px rgb(16 24 22 / 14%), 0 1px 3px rgb(16 24 22 / 10%)` |
| `shadow/overlay` | `0 4px 12px rgb(0 0 0 / 40%), 0 16px 40px rgb(0 0 0 / 60%)` | `0 0 3px rgb(16 24 22 / 14%), 0 4px 12px rgb(16 24 22 / 8%), 0 16px 40px rgb(16 24 22 / 16%)` |

Figma has not been updated: it still has the effect styles `shadow/card-light`, `shadow/overlay` and `shadow/overlay-light` with the old values, and no `shadow/card`, `shadow/raised` or `shadow/control`.

**Rules**
- A container (card, boxed section, tile, panel) has `shadow/card` and a **transparent** 1 px border, not a visible one. The border keeps the size the same and gives forced-colors mode an edge.
- Borders that carry meaning stay: the input and checkbox edges (`border/input`), error edges, focus rings, the keyboard selection outline, drop indicators, dashed "+ Filter" and drop slots.
- Dividers use `border/default`, which is faint. Keep one only where spacing or a card edge does not already separate.
- A border token is too faint for a pressed fill: use `surface/overlay-pressed`.
- Teal is for actions and text: the primary button, a checked checkbox or toggle, accent text and icons, focus rings, the keyboard selection outline, thin insertion bars and unread dots, the brand mark. The one tinted area is `surface/marked`, the rows marked for bulk edit. Otherwise never a filled or tinted area, a glow or a decorative border.
- A shadow is cut off by a parent with `overflow: hidden` or `auto` and no padding: give it room.
- Colors and shadows come only from tokens.

### Scrollbars

One look for every scroll area, in both modes (`globals.css`): `scrollbar-width: thin`, a `border/input` thumb (3:1 on every surface) and no track. These are the standard properties, so overlay or always shown stays the person's system setting; forced colors use the system's. Code does not set its own scrollbar colors or widths. A scroll area that holds cards or controls with a shadow or a focus ring leaves them room inside its padding (negative margin, the same padding), and a bar never lies on content.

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
| Focus (`:focus-visible`) | 2 px `accent/focus` outline, the one ring everywhere (every element's outline colour is set to it, so a colour transition never passes through another). Offset 2 px on controls, −2 px (inset) on rows and segments so the parent doesn't clip it. In Figma: a `focus-ring` layer with a 2 px `accent/focus` stroke. |
| Keyboard selection in a list (the row holding the roving focus) | A **1 px `accent/focus` inner outline** that follows the row's radius, no fill. Thinner than the focus ring. |
| Marked in a list (bulk edit) | `surface/marked` and the row's checked checkbox. No side bar. |
| Selected or active (board cards, picker, menu and command items) | `surface/selected` (menu items: `surface/overlay-hover`) + the 1 px `accent/focus` inner outline. In menus, pickers and the command menu the outline shows only while the keyboard is used (`data-input="keyboard"` on `<html>`) and in forced colors; a mouse gets the fill alone. A card marked for bulk edit keeps its 2 px bar. |
| Current page (sidebar item) | A raised `surface/panel` pill with `shadow/control`, `type/body-medium` `text/primary` label and `accent/text` icon; no outline. In a sidebar shown at level 3 the fill is `surface/overlay-hover`. |
| On (filter toggle, Display button) | `surface/selected` fill and `accent/text` icon; the Display button also gets a 6 px accent dot. |
| Hover | `surface/hover`. |
| Selected text (`::selection`) | A soft tint, `accent/focus` at 28 %, under the text's own color. |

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
| 2026-12-25 | Lighter redesign: `surface/*`, `border/*` and `border/input` values changed (tables above); `surface/selected` and all hover fills are neutral; light `surface/segment-selected` is white on a tinted track | Fewer borders, less green: teal only highlights actions and text. Owner decision. Figma not updated |
| 2026-12-25 | New `shadow/card`, `shadow/raised`, `shadow/control`; `shadow/overlay` changed; `shadow/card-light` removed; the level edges (`border/default`, `border/strong`) are replaced by the ring in each shadow | Hierarchy from shadows instead of outlines, in both modes. Figma not updated |
| 2026-12-25 | New `border/overlay`, used as `border/default` on level 3 | The faint dark divider could not be seen on `surface/overlay`. Figma not updated |
| 2026-12-25 | `shadow/control` lost its 1 px ring and became a soft shadow; new `surface/control` | Owner: tabs and header buttons should be edged by a shadow, not a border that mixes with the fill. Figma not updated |
| 2026-12-25 | Dark shadows (`card`, `raised`, `control`, `overlay`) are drop shadows only: no inset highlight and no light ring. Light `shadow/raised` lost its ring; board cards use `shadow/control` | Owner: the lighter edge on the top and sides of dark cards. Surfaces differ by their fill. Figma not updated |
| 2026-12-26 | New `surface/marked` (dark `#152B27`, light `#E8F5F2`); marked list rows have it with a checkbox instead of a 2 px side bar, and the keyboard-selected row is a ring without a fill | Design review: a marked row, the keyboard row and a hovered row looked alike. Figma not updated |
| 2026-12-26 | `surface/field` is opaque (`#FFFFFF` / `#1A1D1D`), fields get `shadow/control`, selects and pickers look like secondary buttons; `border/input` unchanged, it is already the lightest value that keeps 3:1 | Design review: a tinted field read as disabled, and selects looked like fields. Figma not updated |
| 2026-12-26 | Themed thin scrollbars (`border/input` thumb, no track); see [Scrollbars](#scrollbars) | The browser's default bar cut into board cards and looked different in each mode |
