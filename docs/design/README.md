# Design

> Issues: [#14 Design tokens](https://github.com/Hagrid862/Thrustq/issues/14), [#16 Component library](https://github.com/Hagrid862/Thrustq/issues/16), [#17 Responsive rules](https://github.com/Hagrid862/Thrustq/issues/17), [#18 Accessibility](https://github.com/Hagrid862/Thrustq/issues/18) · Figma: [Thrustq](https://www.figma.com/design/bCBodUacDyUvydVExG1ekZ/Thrustq)
>
> **Figma is the visual source; these docs are the written spec.** Token and component names here match the Figma variable, text style and component names exactly. If the two disagree, fix one in the same change and note it.

## Index

| Document | Covers | Issue |
| --- | --- | --- |
| [tokens.md](tokens.md) | Colors (dark, light), accent, status / priority / label colors, type, spacing, radii, sizes, elevation, motion, focus and selection | #14 |
| [layout.md](layout.md) | Shell C anatomy and dimensions, sidebar behavior, breakpoints, per-platform navigation, list columns, max widths | #17 |
| [accessibility.md](accessibility.md) | Contrast, focus, keyboard selection, color independence, motion, touch targets, screen readers, testing | #18 |
| [accessibility-checklist.md](accessibility-checklist.md) | The testing checklist run over every screen of the inventory: result per screen, findings, what was not walked | #218 |
| [components.md](components.md) | Existing components and their props, the to-build list for #16 | #16 |
| [prototypes.md](prototypes.md) | Screen prototypes per issue (#5): Figma pages, flows and open points | #5 |
| [icons.md](icons.md) | Tabler Icons (web), SF Symbols (native), custom status and priority icons | #15, #14, #16 |

## Principles

From the Design system page, section 01.

| Principle | Means |
| --- | --- |
| **Calm UI** | Information when you need it, quiet when you don't. Neutral surfaces, one accent, no decoration. |
| **Dense** | 36 px rows, 13 px body text, 28 px controls. Whitespace comes from rhythm, not big paddings. |
| **Keyboard-first** | Every action has a shortcut and a visible focus. The selected row is always obvious (1 px accent outline). |
| **Dark-first, light equal** | Designed in dark, shipped with an equal light theme. Same tokens, two modes, following the system. |
| **One accent: teal** | Teal is the only brand color: selection, focus, primary action. Statuses never use it, and it is never the fill of an area. |
| **Never color alone** | Statuses have shapes, priorities have bars, labels show names. Color only reinforces. |

## Chosen shell: Shell C

**Bare 240 px sidebar on the canvas, a 44 px header card, and a content card below it.** 8 px margins and gap; cards use radius 12, `surface/panel` and `shadow/card` (no visible border). Details in [layout.md](layout.md). The Figma file has not been updated for the lighter redesign of 2026-12-25 (softer borders, shadows for depth, neutral selection): [tokens.md](tokens.md) has the current values.

Why: the sidebar stays quiet on the canvas (it's navigation, not content). The header reads as a toolbar for the page. The content card is the loudest surface. It costs no width compared with a single panel.

Rejected:
- **Shell A, flush sidebar + one panel** (header inside the panel as a sticky bar). Calmest, and one scroll surface. Not chosen: the owner preferred the header as its own card.
- **Shell B, three cards** (sidebar, header, content each a card). Three outlines and gutters compete with the content, and the sidebar card costs about 8 px of width.

## Figma file

[Thrustq](https://www.figma.com/design/bCBodUacDyUvydVExG1ekZ/Thrustq):

| Page | What's there |
| --- | --- |
| **Design system** | Sections 01–09: overview, color, status and priority, typography, spacing / sizes / radii (with the icons block), layout, elevation and motion, components, accessibility and open items. |
| **Components** (`2:1604`) | Foundations in frame "00 foundations" (`1:89`: icons, avatar, chips, `sidebar/item`, list row). Built component sets, one numbered section each (Dark card with the set, Light card with every variant, usage notes): 01 `button`, 02 `filter/chip`, 03 `filter/bar`, 04 `segmented/segment`, 05 `segmented/control`, 06 `input` and `field`, 07 `picker/item`, 08 `picker`, 09 `menu` and `command menu`, 10 feedback, 11 board, 12 issue view, 13 empty and error states. |
| **Prototype: Issue list** (`16:10846`) | Screen prototypes for #19, built from the components. Includes the Shell C frames (dark `1:1683`, light `1:2073`). Other prototype issues under #5 get their own page. |
| **Prototype: Issue view** (`18:21338`) | Screen prototypes for #20, flow "Issue view". |

Variable collections: `Thrustq / colors` (modes Dark, Light) and `Thrustq / dimensions`. All colors are opaque except `overlay/scrim` (the scrim behind the command menu and dialogs). Text styles: `type/*` (product) and `doc/*` (only for the documentation page).

## From design to code

> **Final since the setup issue [#32](https://github.com/Hagrid862/Thrustq/issues/32).**

Figma names are lowercase slash names, for tokens (`surface/bg`) and components (`list/issue-row`, `segmented/control`) alike. Code names are derived mechanically:

| Figma | Rule | Example |
| --- | --- | --- |
| Token or style name | `/` → `-` (kebab-case CSS variable) | `surface/bg` → `--surface-bg`, `shadow/card` → `--shadow-card` |
| Component name | Parts joined: **PascalCase** for the component (React and SwiftUI), **kebab-case** for the file | `button` → `Button` (`button.tsx`); `filter/chip` → `FilterChip` (`filter-chip.tsx`); `segmented/control` → `SegmentedControl`; `list/issue-row` → `ListIssueRow`; `sidebar/item` → `SidebarItem` |
| Component property | camelCase prop; variant values stay as written | `Leading icon` → `leadingIcon`; `Type=icon-primary` → `type="icon-primary"` |

The token values live in one generated file per platform; nobody types hex values in components.

| Figma | Web: CSS variable | Web: Tailwind theme | Swift |
| --- | --- | --- | --- |
| `surface/bg` | `--surface-bg` | `bg-surface-bg` (color mapped to `var(--surface-bg)`) | Asset catalog color set `surface/bg`, exposed as `Color.Thrustq.surfaceBg` |
| `text/secondary` | `--text-secondary` | `text-text-secondary` | `Color.Thrustq.textSecondary` |
| `accent/600` | `--accent-600` | `bg-accent-600` | `Color.Thrustq.accent600` |
| `space/8` | `--space-8` (`8px`) | spacing `8` | `Spacing.s8` (CGFloat) |
| `radius/6` | `--radius-6` | `rounded-6` | `Radius.r6` |
| `size/row` | `--size-row` | `h-row` | `Size.row` |
| `type/body` | `--type-body-*` (size, line height, weight, tracking) | text utility `text-body` | `Font.Thrustq.body` (SF Pro, same size and weight) |

- **Modes:** web follows the system (`prefers-color-scheme`) unless the person chose Light or Dark ([Theme](#theme-web)). Swift uses the asset catalog's Any / Dark appearances.
- **Generation:** export the variables from Figma (or a JSON copy kept in the repo) and generate the CSS, Tailwind theme and asset catalog from it with [Style Dictionary](https://styledictionary.com/), set up with the first styled screen ([setup guide](../guides/setup.md#conventions)).
- **Shadows:** `shadow/card`, `shadow/raised`, `shadow/control` and `shadow/overlay` become `--shadow-*`, with a value in each mode. They are set in the token JSON; Figma still has the older effect styles.
- **Not in Figma:** motion durations and easing exist in the spec ([tokens.md](tokens.md)) but not as Figma variables or styles. They are added in code under the same naming rule (`--motion-menu-in`).

## Theme (web)

> [#699](https://github.com/Hagrid862/Thrustq/issues/699).

System (the default), Light or Dark, from the **Theme** submenu of the workspace menu or "Change theme…" in the command menu. Kept **per browser** in the `thrustq-theme` cookie, so the server renders the page in it (`data-theme` on `<html>`): no flash and no inline script, which the Content Security Policy would refuse. A page load sends the cookie again from the server (`proxy.ts`), since Safari keeps one that a script set for 7 days only. The generated `tokens.css` has the dark values on `:root`, the light ones under `prefers-color-scheme: light` for a page without a chosen dark theme, and again for `data-theme="light"`. Code that needs the mode reads the CSS variables, never the media query.

## Headless primitives (web)

> Decided in [#160](https://github.com/Hagrid862/Thrustq/issues/160), 2026-12-08.

**[Base UI](https://base-ui.com) (`@base-ui/react`, 1.9) is the one headless library for behavior that HTML doesn't give us**: popover, tooltip, dialog and alert dialog, dropdown and context menu, combobox (pickers) and the command menu's dialog. Toasts are our own component. No second library (Radix, React Aria, Headless UI) is added next to it.

Why Base UI:
- **Coverage.** It has every overlay the components need in one package: `Popover`, `Tooltip`, `Dialog`, `AlertDialog`, `Menu`, `ContextMenu`, `Combobox` (input + listbox with `aria-activedescendant`, as in [accessibility.md](accessibility.md#pickers)), `Autocomplete` and `Toast`. Radix has no combobox, so pickers and the command menu would need a second library (cmdk).
- **Alive and current.** Built by the Radix and Floating UI authors (MUI), stable since 1.0, a minor release about every month (1.9.0 on 2026-10-09). Peer range `react ^17 || ^18 || ^19`; works with React 19 and the App Router.
- **Styles with Tailwind data attributes**, no CSS of its own: `data-open`, `data-highlighted`, `data-checked`, `data-disabled`, `data-side`, and `data-starting-style` / `data-ending-style` for enter and exit transitions, so the motion tokens stay plain transitions (and turn into opacity-only under reduced motion through `globals.css`).
- **Size.** One package with per-component entry points (`@base-ui/react/popover`); only what is imported ships. Positioning is Floating UI, which we would need anyway.

React Aria (`react-aria-components`) was the close second, with the most thorough accessibility work. Rejected because it brings its own layers (collections, press events, i18n) and a larger bundle than a dense, keyboard-first UI needs, while Base UI covers the same patterns. Radix was rejected for the missing combobox.

**Usage rules**
- **Native first.** Use the HTML element when it already has the behavior: `button`, `input`, `textarea`, `input type="checkbox"` (also for the toggle, with `role="switch"`), radios (`SegmentedControl`). These stay server-renderable and need no JavaScript. Base UI is for focus management, dismissal, positioning and composite keyboard patterns.
- **One wrapper per Figma component.** Base UI is imported only inside `apps/web/components/<name>.tsx` (e.g. `popover.tsx`, `menu.tsx`, `picker.tsx`); screens use our components, never `@base-ui/react` directly. Import per component: `import { Popover } from '@base-ui/react/popover'`.
- **Style with token classes and state data attributes** (`data-highlighted:bg-surface-overlay-hover`, `data-open:…`), joined with `cx`. Don't use the function form of `className` or `render`, so wrappers can stay server components where Base UI allows it.
- **Motion:** enter and exit with `data-starting-style:` / `data-ending-style:` transitions using the motion tokens (`--motion-menu-in`, …), never keyframes.
- **Labels and errors** for our inputs come from our own `Field` (`field.tsx`), which wires `aria-describedby` and `aria-invalid` on `TextInput` and `Textarea`. A Base UI control placed in a `Field` gets the same ids through `useFieldControl`.
- Check new Base UI parts against [accessibility.md](accessibility.md) (roles, names, focus return, `Esc`) in the component's test; the library's defaults are not taken on trust.
