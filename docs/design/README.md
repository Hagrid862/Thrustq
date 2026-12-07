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
| [components.md](components.md) | Existing components and their props, the to-build list for #16 | #16 |
| [prototypes.md](prototypes.md) | Screen prototypes per issue (#5): Figma pages, flows and open points | #5 |
| [icons.md](icons.md) | Tabler Icons (web), SF Symbols (native), custom status and priority icons | #15, #14, #16 |

## Principles

From the Design system page, section 01.

| Principle | Means |
| --- | --- |
| **Calm UI** | Information when you need it, quiet when you don't. Neutral surfaces, one accent, no decoration. |
| **Dense** | 36 px rows, 13 px body text, 28 px controls. Whitespace comes from rhythm, not big paddings. |
| **Keyboard-first** | Every action has a shortcut and a visible focus. The selected row is always obvious (2 px accent bar). |
| **Dark-first, light equal** | Designed in dark, shipped with an equal light theme. Same tokens, two modes, following the system. |
| **One accent: teal** | Teal is the only brand color: selection, focus, primary action. Statuses never use it. |
| **Never color alone** | Statuses have shapes, priorities have bars, labels show names. Color only reinforces. |

## Chosen shell: Shell C

**Bare 240 px sidebar on the canvas, a 44 px header card, and a content card below it.** 8 px margins and gap; cards use radius 12, a 1 px `border/default` and `surface/panel`. Details in [layout.md](layout.md).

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
| **Prototype: Issue view** (`18:21338`) | Screen prototypes for #20 (in review), flow "Issue view". |

Variable collections: `Thrustq / colors` (modes Dark, Light) and `Thrustq / dimensions`. All colors are opaque except `overlay/scrim` (the scrim behind the command menu and dialogs). Text styles: `type/*` (product) and `doc/*` (only for the documentation page).

## From design to code

> **Final since the setup issue [#32](https://github.com/Hagrid862/Thrustq/issues/32).**

Figma names are lowercase slash names, for tokens (`surface/bg`) and components (`list/issue-row`, `segmented/control`) alike. Code names are derived mechanically:

| Figma | Rule | Example |
| --- | --- | --- |
| Token or style name | `/` → `-` (kebab-case CSS variable) | `surface/bg` → `--surface-bg`, `shadow/card-light` → `--shadow-card-light` |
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

- **Modes:** web uses `prefers-color-scheme` to pick Dark or Light values (system-driven; no manual override in the MVP). Swift uses the asset catalog's Any / Dark appearances.
- **Generation:** export the variables from Figma (or a JSON copy kept in the repo) and generate the CSS, Tailwind theme and asset catalog from it with [Style Dictionary](https://styledictionary.com/), set up with the first styled screen ([setup guide](../guides/setup.md#conventions)).
- **Effect styles:** `shadow/card-light` (light mode only, verified in Figma) becomes `--shadow-card-light`; in dark mode the variable is `none`.
- **Not tokens yet:** the level-3 shadow, motion durations and easing exist in the spec ([tokens.md](tokens.md)) but not as Figma variables or styles. They are added in code under the same naming rule (`--shadow-overlay`, `--motion-menu-in`).
