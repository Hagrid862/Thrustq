# The look: Lurt

The web app is drawn with the UI library [Lurt](https://www.npmjs.com/package/@lurtia/lurt) (`@lurtia/lurt`, on Base UI). The library's theme is the source of the look; it is not the look of the Figma file any more. **Where this page and [tokens.md](tokens.md), [components.md](components.md) or [layout.md](layout.md) disagree about a color, corner, shadow, size or motion, this page wins.** What those pages say about contents, behavior, wording and keyboard use still holds. The native apps are not changed.

## Theme

| Part | Now |
| --- | --- |
| Colors | Our names (`surface/panel`, `text/secondary`, …) take their values from Lurt's theme (`apps/web/tokens/lurt-colors.ts`, `apps/web/app/globals.css`). The accent is our teal, not Lurt's blue (below). Status, priority, label and avatar colors are ours. |
| Corners | Cards, menus, popovers and dialogs 24 px (`rounded-xl`); rows, group headers, board columns and items inside them 16 (`rounded-lg`), which is 24 less the 8 px around them; board cards 8 (`rounded-md`), which is 16 less the column's 8; keycaps 6 (`rounded-xs`). Buttons, fields, chips and sidebar rows are pills (`rounded-control`). |
| Shadows | The two shell cards `shadow-soft-4`; board cards `shadow-soft-2`, `soft-4` under the pointer; what floats (menus, popovers, panels, bars, toasts) `shadow-soft-5`; dialogs `shadow-elevation-6`. No borders on cards. |
| Spacing | Tailwind's scale: 1 is 4 px (`p-2` is 8 px). It was 1 px per step. |
| Layers | `z-dropdown` 100, `z-sticky` 200, `z-modal` 400, `z-toast` 500. |
| Page | Header card 56 high, content card, 8 px gaps and margins; the content card has 8 px padding. Rows 40 (44 for touch). |

A Lurt component used for the first time needs `pnpm --filter @thrustq/web lurt-css`: the stylesheet has the classes of the imported components only ([performance.md](../guides/performance.md#the-stylesheet)).

## Content widths

The content card fills the window; what is in it has one of three widths, always in the middle of the card. A page picks it with `width` of `ShellContent` (`apps/web/components/shell-content.tsx`), which is the card's side padding, so the whole card still scrolls. No page sets a width of its own at the left edge.

| `width` | Wide | Pages |
| --- | --- | --- |
| `text` | 760 | A document. Settings pages have a width of their own, up to 1760 ([settings pages](#settings-pages)) |
| `page` | 1152, which is the whole card in a 1440 px window | A page about one thing: an issue, a project's overview, an initiative (760 of text, 32 px of space and the 300 px tile of the properties, together 1092 in the middle, `components/properties-layout.ts`). The simple lists: Inbox, Triage queue, Cycles, Documents, Search, the Archive, the Trash. The chart of Insights |
| none | The whole card | What uses the room: issue lists and the board (a project, a team, a cycle, My issues, a saved view), the timeline, the tables of projects and of initiatives, dashboards |

Empty states, "Not found" and error messages stand in the middle of the card.

An empty state (`components/empty-state`) has an icon in a filled circle, a sentence that says what there is not, a line that says what will be here or what brings it, and at most one thing to do. A page that can't be filled from itself links to where to go: "Go to My issues", "See archived issues". A loading skeleton has the width of the page that comes.

## The accent

Teal, with the values it had before Lurt. They are the `accent/*` tokens and `surface/selected` in `apps/web/tokens/{light,dark}.json`; one `:root:root` block in `app/globals.css` gives them to Lurt's variables (accent, its text, tints, selected rows, focus ring, first chart series and `info`, which Lurt draws blue). No component is changed. `tokens/lurt-accent.test.ts` fails when a Lurt upgrade adds an accent variable the block doesn't set.

Two values moved for contrast on Lurt's surfaces: light `accent/text` is `#0B7461` (was `#0B7663`, 4.40 on the pressed fill) and dark `surface/selected` is `#18211F` (was `#1E2826`, which put `text/tertiary` at 4.19). `accent/soft-hover` and `accent/soft-pressed` are new: Lurt's tinted controls need them.

## Pages outside the shell

Sign-in, the sign-in link, invitations, unsubscribe, the start page and the full-window notices (not found, app error, local copy).

- The screen sits in one card (`AuthCard`): 424 wide, `rounded-xl`, `shadow-soft-4`, padding 32 (24 on phones). The footer line is inside it, under a divider.
- Fields and buttons there are 48 high (`TextInput size="lg"`, `Button size="large"`), buttons across the card.
- Beside it from 1024 px, `auth/brand-panel`: a `surface/selected` card with no border, grid or glow, the fact about the step in an accent pill, and preview cards that look like board cards. A low window drops one preview card, a lower one the whole preview.
- Narrower than 1024 px, `auth/brand-hero` stands above the card and is as wide as the card.
- A notice with no brand panel is `StandalonePage`: the lockup top left and the same card in the middle.
- A screen that goes through steps wraps them in `StepSwap` (the old one fades out, the new one in, the card eases to its height; at other times it follows its content). A message under a button is `FormMessage`, which folds open and closed with the gap above it (`gap`).

## Insights and dashboards

| Part | Now |
| --- | --- |
| Header | "Insights" with "Chart \| Dashboard" as pill links (`components/page-tabs`), like a project's pages. |
| Settings of a chart | Lurt's `Select` (`components/dropdown-select`; a bottom sheet on a phone) in one filled tile. A setting the measure doesn't have closes its width and opens it again. |
| A chart | A filled tile (`components/insight-tile`) with its title and buttons; the figures, the drawing and the numbers are panels in it. A dashboard is a grid of the same tiles, which slide to their places; the tiles of a row are as high as its highest, and a line chart in it takes the height that is over. Its figures stand in one line, or two and two in a narrow tile. |
| Bars, columns, scatter | Lurt's `BarChart` and `ScatterChart`, teal where there is one series. They read with the pointer and the arrow keys; `Enter` opens what is picked. Laid over Lurt's lying bars, the app adds each bar's value at the end of its line and a button on its name, for a screen reader and the Tab key. On the Chart page the exact numbers, and for counts each one's share, are a `NativeTable` beside the chart, as high as it is; under the chart where there is no room, or where a column for every segment needs the line. On a dashboard they are under "Show numbers", a Lurt `Collapsible`. |
| Where the app overrides Lurt | Lurt rings each dot in the surface's colour, which paints out the dot before it on a dense plot: only the picked dot keeps the ring. A segment of a time, one bar under its slice, is coloured by its key, as Lurt colours by series. |
| Dialogs | The issues behind a bar are a Lurt `Modal` (a bottom sheet on a phone). |
| Kept the app's own | The tiles (Lurt has no figure tile), the header pills and the empty sentence, as on the other redesigned pages. |
| Coming and going | Figures and settings open and close their width, notes fold, a chart fades in as it takes another's place, and dialogs close with motion. |

## Page headers

- The button that makes something new is the primary one, 28 px with a plus, at the right end: "New initiative", "New label", "New template", "Create token", "Create webhook".
- Pages of one thing are `PageTabs`: pill links, the current one tinted. A choice of how to draw a list is a `SegmentedControl`: its chosen segment is filled with the accent.
- A header card under 896 px (a laptop's window beside the sidebar) shows Filter, Display and List \| Board as icons (`headerLabel` in `components/shell-header`), so that the page's name is not cut away. A cycle's dates show from 1024 px.
- On a phone the second line is as high as its touch targets on every page.

## Building a screen

- Use the app's own parts in `apps/web/components/` (`Button`, `IconButton`, `TextInput`, `DropdownMenu`, `Picker`, `Popover`, `ConfirmDialog`, `SidebarItem`, …). They wrap Lurt and add shortcuts, tooltips and offline reasons.
- An overlay Lurt has no component for takes `overlaySurface`, `modalSurface` and `scrimClass` from `components/overlay.ts`.
- A form in a dialog takes `formDialog` from the same file: 400 px in the middle, a bottom sheet on a phone. A dialog with a shape of its own adds `phoneSheet` for that.
- Pickers are all 312 px wide, as the calendar is. A date in a form is a `DateInput` (typed, or picked from a calendar), not the browser's own field.
- Every form field is Lurt's, through the app's part for it: `TextInput`, `Textarea`, `Checkbox`, `Toggle`, `DropdownSelect` (or Lurt's `Select` where several are picked), `DateInput`, `DateRangeFields`, `EditableTitle` and `PictureField`; `TimeField`, `TagsInput` and `FileUpload` are used as they are. No native date input, select, checkbox or radio. Two things stay the browser's: the text area of the markdown editor ([why](#kept-as-it-was)) and the hidden file inputs behind a button.
- On a filled tile (`bg-surface-group-header`) secondary and disabled buttons take a lighter or darker fill of their own, set once in `app/globals.css`: the usual one is the tile's color.
- Cancel in a dialog is the secondary button, in `ConfirmDialog` too.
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

- What `motion-fold` and `motion-reflow` fold is their one child: it must be free to shrink. Put a box with a `min-h-*` inside a plain `<div>`, or it opens and closes in one step.
- The sidebar's landmark is `SidebarLandmark`, a `nav` in Lurt's `Sidebar`: that one is an `aside`, which can't have the role of a navigation, so it gets `role="none"` and no name.
- Disabled menu items and picker options can be reached with the arrows and say why they are disabled.
- A picker opens on its current value, and `Tab` stays inside it until it closes.

## The component catalog

`/dev/components` (development only) shows the app's parts in their variants and states; `/dev/design` shows the tokens, `/dev/issue-list` and `/dev/board` the list and the board on generated data. Every file in `app/dev/components/sections/` is one card (`Specimen`), so a new part is a new file and nothing else changes. A part that no screen uses is removed, with its specimen. The header's switch sets the theme, the same one the app keeps.

The catalog shows the app's own parts that need no workspace data. What reads the local copy (rows, cards, the status, priority and assignee pickers, the filter bar, the bulk bar, the command menu) is looked at on its own screen.

## Settings pages

Every settings page (workspace, members, teams, labels, templates, integrations, webhooks, team; profile, notifications, appearance, keyboard shortcuts, sessions, API tokens; project) is built from `components/settings-section.tsx`:

- **`SettingsSidebar`** (`components/settings-sidebar.tsx`): while a settings page is open, a project's included, it takes the place of the app's sidebar, in the dock, as icons only and in the drawer. "Back to app" leads to the page the person came from, with its filters, else to My issues (`lib/settings/return.ts`). Under it are "You" and "Workspace" with the pages the person may open; a team's settings are under "Teams", and an open project's have a group of their own on top. The two sidebars slide past each other (`Panel` in `components/sidebar.tsx`). In an open drawer, "Settings" in the workspace menu leaves the drawer open, with the list in it.
- **`InviteButton`**: "Invite people" in the header of Members, a team's and a project's settings, as the sidebar's row of that name is away.
- **`SettingsPageColumn`** (`components/settings-page.tsx`): the content, as wide as the card up to 1760, the same on every page. It is a container (`@container`): what is in it lays itself out by its width and not the window's.
- **`SettingsColumns`**: the tiles in two columns from 960 px of content, under each other below. Labels, templates, notification types and webhooks stand two on a line, shortcuts in up to three columns. Text stays within 560 and fields within 480.
- **Appearance**: the themes are three drawn cards, a Lurt `RadioGroup`.
- **`SettingsColumn`**: 760 wide, tiles 8 px apart; only the component catalog uses it now.
- **`SettingsSection`**: a filled tile (`bg-surface-group-header`, `rounded-lg`, no border) with an `h2`, an optional line under it and buttons at the end of the heading's line.
- **`LeaveWorkspace`** (`components/leave-workspace.tsx`): the last tile of General, for everyone. A member and a guest have only this one there.
- **`SettingRow`**: a setting's name on the left, its control at the right; a group of them stands 4 px apart. **`settingsRow`**: a row of a list in a tile (`rounded-md`, 40 px, 44 on phones).
- **`SettingsMessage`**: why something is unavailable or what went wrong; it folds in and out.

Motion: rows come, go and slide with `useListMotion`; blocks fold with `Fold`; what replaces a placeholder fades in (`arrival`). A dialog keeps what it is about while it closes (`useKeptDialog`). A dialog opened from a row lives above the list, so it closes with its motion after the row has gone, and a `ConfirmDialog` stays mounted and is opened, because one mounted already open takes no first focus. On a phone a table drops its extra columns and says them under the name.

## Lists and the board

| Part | Now |
| --- | --- |
| Group header | 32 px (44 on phones), filled, with the count in a pill and "+" inside its right end. Groups stand 4 px apart. |
| Opening and closing a group | The rows slide out from under the header and back (`lib/list/use-group-fold`). Rows are flat siblings for the windowing, so `motion-fold` can't do it. |
| Board | Columns 300 wide and 8 apart, filled with `surface/column`, their header inside. Cards have 16 px of padding, a 24 px avatar, a title in medium and no border. A card that is held keeps its hover fill. Hiding a column with the pointer leaves the board where it is; from the keyboard the focus goes to its "show" button. |
| Filter chips, board columns | Each comes and goes on its own (`motion-item`), with `lib/use-ever-present` keeping what left until it has gone. "+ Filter" is a chip with no fill until it is hovered, not a dashed one. |
| Bulk bar | A floating pill: the count, the actions with their icons, "Clear selection". Under 640 px wide it has no icons, and scrolls if it still doesn't fit. |

## Pages about one thing

A project's overview and an initiative show how it is going first, then what it is made of. Forms are out of sight until they are asked for.

| Part | Now |
| --- | --- |
| Progress | `components/progress-tile`: how much is done, the health, a bar, and up to three figures under it, equally high. |
| Latest update | Right under the progress. "New update" opens the form, which closes again once it is posted. |
| Sections | `SectionHeading`: the heading, the count in a pill, and at the end of its line a "+" that opens the form that adds one. |
| Rows | What is done now and then (edit, remove, reorder) is in one "⋯" menu, `RowMenu`. The name of the menu says whose it is. |
| An initiative's timeline | As wide as the page, not only as the text column. |

## Pages built on issue lists

| Part | Now |
| --- | --- |
| Project "Issues \| Overview" | Pills (`components/page-tabs`), the same as on Insights and the Archive. |
| Project overview | Laid out like the issue page, the text and the tile centred together ([content widths](#content-widths)): 760 of text and, from 1024 px, the properties in a 300 px filled tile beside it, which stays in view while the page scrolls. Below that the tile stands above the text. In the tile each field is a row: name, then control, the same controls as on an initiative (`components/property-fields`). |
| Initiatives and milestones | Rows like a list's, with a hover fill. |
| Triage queue | The queue on the left, the picked issue beside it with its text, properties and the same buttons, so that it can be read before it is accepted. Moving through the queue changes what is beside it. A row shows "Accept"; the rest is in its menu. On a narrow card there is only the queue, and the title opens the issue. |
| Coming and going | An initiative, a milestone or a queued issue opens its height and folds away (`components/fold-list.tsx`); the description and its editor, a milestone and its form swap with a fade; "Mark all as seen", "Update view" and "Show snoozed" open their width; an empty state fades in. |

## Simple list pages

The Inbox, Projects, Teams, Members, Labels, Templates, Search, the Archive and the Trash are drawn like the issue list.

| Part | Now |
| --- | --- |
| Inbox | Under headings for the day: Today, Yesterday, Last 7 days, Older. A row has two lines and is 56 px high everywhere: the title and the ID, then who did what and the words of the comment. The avatar is 28 px. |
| Teams | A row shows who is in the team (`AvatarStack`), its projects and its running cycle; "Team settings" and "Leave team" are in the row's menu. |
| Projects | Progress is a bar with "28/35" after it, the lead an avatar. The Triage projects are left out until "Show triage projects" in the filter menu. "New project" is in the header. Under 1024 px the table stands closer and the lead and the priority are their pictures alone. |
| Rows | `listRow` (`components/list-heading`): 40 px (44 on phones), 16 px corners, a fill under the pointer. They span the list, which is up to 1152 wide in the middle of the content card ([content widths](#content-widths)). |
| Bar over a list | `ListHeading`, the look of the group header: "Members", "Pending invitations", a label group, a team's templates, a kind of search result, the Trash's "Select all" and its buttons. The projects table's column headers are filled the same way. |
| Filters | The header's "Filter" opens a menu, and the set ones are chips over the list (`FilterChipsBar`), as on the issue lists. On the projects page each field takes one value, and "Show archived" is in the same menu. |
| Nothing matches | The same sentence and "Clear filters" as on the issue lists, in the middle of the card. Focus then moves to the page. |
| Trash | "Select all" shows a dash while only some are selected. |
| Projects on a phone | No table: a row per project with two lines, and the sort is a menu of the header. |
| Motion | `lib/list/use-list-motion`: a row that comes fades in, one that goes fades out where it was, and the others slide to their places. It also covers the windowed Inbox, where `motion-fold` can't. |

## Planning pages

Cycles, initiatives and the timeline.

| Part | Now |
| --- | --- |
| Lists of cycles | Sections "Current", "Upcoming" and "Past" under a `ListHeading` with its count, and `listRow` rows with a completion bar (on a phone under the name, 56 px). The columns stand in line. |
| Over them | Two tiles, equally high: how far the current cycle is, how long it has and how much of the capacity it takes; and the velocity, with a bar for each of the last eight finished cycles, the ones it is taken from in the accent (`components/cycle-tiles`). |
| Cycle details | The numbers are filled tiles. The burn-up is Lurt's `LineChart`, here and on Insights: it reads a day under the pointer and with the arrow keys, and says it in words above the lines. |
| Initiatives | A table drawn like the projects' one (`components/table-look`), on a phone a row of two lines each. "List \| Timeline" look like the List \| Board switch, and are links; on a phone they have a second line of the header, with the actions. |
| An initiative | Laid out like a project's overview; the properties are a `PropertiesTile`, which the project's overview uses too. |
| Fields of these pages | Lurt's `Select` (`components/dropdown-select`; a bottom sheet on a phone) and date picker. |
| Timeline | Still the app's own drawing: a filled bar for the axis, rows with a hover fill, thinner bars that grow in. On a phone the names take at most half of the screen. |
| Coming and going | A sub-initiative or a project opens its height and folds away; so do the tiles over the cycles. Rows of the lists and the timeline slide to their places; loaded content and empty states fade in; the description and its editor swap with a fade. |

## Command menu

The menu (`⌘K`) is Lurt's `CommandPalette` (`apps/web/components/command-menu.tsx`). What it lists, in which order and in which steps is the app's (`apps/web/lib/command-menu/`); the library draws it. It replaces the `command menu` frame for size and layout; what [components.md](components.md) and [accessibility.md](accessibility.md#menus-and-command-menu) say about contents and keys holds, `Home` and `End` added.

| Part | Now |
| --- | --- |
| Panel | The library's, near the top of the window, but 640 wide (the library's is 440), so that the titles of issues fit on a line. No footer on phones. |
| Rows | Icon, title, then the second line under it: the description, or why the command is unavailable. A title longer than the panel wraps and is not cut. The highlighted row shows `↵` in place of its shortcut. |
| Reference | An issue's ID, or "3 issues", is the start of the title: a row has no slot of its own for it. |
| Phones | A bottom sheet under 640 px. Its button says "Close", not "esc". |
| Nothing typed | A step that searches (`/`) shows the field alone, not "No results". |
| Focus | Back to what had it when the menu opened. If that is gone (a row left behind by "Go to Inbox"), it stays on the page: the library's own return, which would pick another control, is off. |

## Kept as it was

The Markdown renderer, the editor, the board's drag and windowing, the timeline and the list's windowing are the app's own. They take the theme, not Lurt's components.

The renderer and the editor are drawn like Lurt's, without its components:

- Lurt's `Markdown` has no issue links, `+++` sections or parsing in a worker.
- Lurt's `MarkdownEditor` (0.2.0) could take our pickers (`mentions`, `triggers`, `commands`) and our preview (`renderPreview`). It has no place for the host's buttons inside the field, takes no files from outside it (`actionsRef` only opens the file dialog), and its toolbar always stands over the text or is off, where ours comes with a selection. Look at it again when a Lurt upgrade closes these.

What they take from Lurt's look:

- The editor is one field: the Write / Preview switch, the text and the host's buttons (`footer`) share one edge, 24 px corners.
- In a text, code, quotes and tables have no border (with forced colors, where fills are gone, they get one). What is filled takes `row`, and the page's surface inside a `+++` section, which is a tile that eases open.
- Reactions are Lurt's pills in its `TagGroup`.
- Comments, replies and updates come in, and fold away when deleted, with `lib/writing-motion.ts`.

## Issue page and peek

| Part | Now |
| --- | --- |
| Layout | The text column (760) and, from 1024 px, the properties beside it, a 300 px filled tile, are centred together in the content card ([content widths](#content-widths)). The tile stays in view while the page scrolls; below, the tile stands under the title. No divider. |
| Properties | Its own heading, 40 px rows (44 for touch) with 8 px corners inside the tile's 16. Label chips are filled with the panel color. The due date is a `DateInput` that looks like the other rows: its border shows once it is focused or refuses what was typed. |
| Blocks | Sub-issues, Relations, Pull requests and commits, and Activity each have a filled header bar like a list's group header (32 px, 44 on phones), with the count in a pill and the block's buttons at its end, or on a second line where there is no room. Rows below are like a list's rows. While an issue has no sub-issues, the two buttons stand alone, with no bar. |
| Under the description | The reactions and "Attach a file" share one line. |
| Coming and going | A sub-issue, relation or link opens its height and folds away (`components/fold-list.tsx`); so do the blocks, the parent line, the archived notice, the triage buttons and the properties that depend on a team's settings. |
| Peek | No lines: the properties are pills like a label's, "Open issue" is a button, and the counts stand in a filled bar at the bottom, 8 px inside the panel. |
