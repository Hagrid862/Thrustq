# Layout and responsive rules

> Issue: [#17 Define responsive rules](https://github.com/Hagrid862/Thrustq/issues/17) · Figma: [Thrustq](https://www.figma.com/design/bCBodUacDyUvydVExG1ekZ/Thrustq), page "Design system" section 06, and Shell C on page "Prototype: Issue list" (dark `1:1683`, light `1:2073`)
>
> **Figma is the visual source; this doc is the written spec.** Builds on [platform differences](../product/platform-differences.md) and [tokens](tokens.md).

## Shell C anatomy

Measured on the 1512 × 982 frame.

```
x 0          240                                              1504 1512
y 0  ┌──────────┬──────────────────────────────────────────────────┐
  8  │ top row  │ ┌ header card · 44 ───────────────────────────┐  │
 52  │ (44)     │ └─────────────────────────────────────────────┘  │
 60  │ sidebar  │ ┌ content card · 914 ─────────────────────────┐  │
     │ 240      │ │ group header 32                             │  │
     │ bare on  │ │ row 36 …                                    │  │
     │ surface/ │ │                                             │  │
974  │ bg       │ └─────────────────────────────────────────────┘  │
982  └──────────┴──────────────────────────────────────────────────┘
```

| Part | Spec |
| --- | --- |
| Frame padding | top 8, right 8, bottom 8, left 0 |
| **Sidebar** | 240 wide (`size/sidebar`), bare on `surface/bg`, side padding 12, so items are 216 wide |
| Sidebar top row | 44 high (y 8–52), centered on y = 30, the same center line as the header card |
| Sidebar items | 28 high (`size/sidebar-item`), 2 px apart, groups 16 apart; a team row has its initial on a 16 px `surface/chip` tile, and what stands under it indents 24, so its icons line up with the team's name |
| Sidebar footer | ends at y = 974, the same as the content card |
| Selected sidebar item | 12 px from the window edge and 12 px from the cards |
| **Main column** | x 240–1504 (fills the rest) |
| Header card | 44 high (`size/header`), y 8–52 |
| Gap | 8 |
| Content card | y 60–974 (914 high) |
| Both cards | radius 12, `surface/panel`, `shadow/card`, whose 1 px ring is the edge (no visible border; [tokens](tokens.md#elevation)). The Figma frames still show the earlier border and light-only shadow |
| Content card padding | 4 on all sides |
| Group headers and rows | 32 and 36 high, radius 6, clipped; inset 4 from the card edge (1254 wide here) |

On a page of Settings the sidebar holds the [settings pages](#settings-pages) instead. **Sidebar contents, top to bottom:** workspace menu and the Create issue button (top row); "Search issues…" with a `/` keycap; Inbox with the unread count; My issues with the "new" marker count; Saved views; Team views; "Teams" with "+" for owners, each team with "Current cycle" and "Cycles" (when cycles are on), its Triage project and projects (lock icon for private); footer with "Invite people" for owners and the sync indicator, which shows only "Offline, changes will sync" or "Syncing…" and **nothing when everything is synced**. A box of the sidebar that scrolls (the views, "Teams") fades its last 40 px while something is below them. While the sidebar is out of sight (collapsed, or below 1024 px) the same indicator sits in the header card, right before the actions (#441); see [Sync indicator](#sync-indicator-441).

**Header controls** are 28 px (`size/button`) on every page; 24 px is for controls inline in rows and cards. A page with a create action shows it as a primary button with a "+". Switches between pages ("Issues | Overview", "List | Timeline", "Archived | Trash", "Insights | Dashboard") are tabs right after the title, drawn as a segmented control ([one selected style](components.md#shared-patterns-of-pages-code-no-figma-frame)), and the title is the same on both tabs ("Insights", "Initiatives"), so the tabs don't move. Team settings and project settings have a breadcrumb: "Team / Team settings", "Team / Project / Project settings" (the team leaves below 768 px). Buttons on a page or a section heading ("Add member", "New document", "New sub-initiative", the description's "Edit", "Save" and "Cancel", the Insights export and dashboard buttons) are 28 px too; the issue's header row and the toolbar row of the Trash stay 24. On a phone every action of a header is a 44 px ghost icon with its words for screen readers, and a text button inside a page is at least 36 high. Settings pages are under [Settings pages](#settings-pages).

**Header contents (project list view):** breadcrumb team / project, lock icon if private, progress (Should: "3/7" in `text/tertiary`, issues in Done out of all issues except the Canceled ones, which are neither done nor left to do; nothing while that total is 0; read as "3 of 7 issues done"); the Issues | Overview tabs; a spacer; then on the right the List | Board switch (icons only), Filter (`filter/toggle`), [Display](components.md#display-options-694) and the more menu (the build has Create issue there). No issue total: counts are on the status group headers. **My issues** adds a small "Mark all as seen" text button left of Filter, only while there are unseen assignments. The **Inbox** (`/{workspace}/inbox`, #436) has the title, a small "Mark all as read" text button on the right while something is unread, and one flat list of rows in the content card ([components](components.md#inbox-436)). When filters are set, a filter chip row (36) appears at the top of the content card, above the first group. A project's Issues | Overview links follow the breadcrumb; below 768 px the header has no room for them, so they get a second line with the header's actions at its end, and the breadcrumb and search keep the first. On a page without such links, the actions go to a second line below 768 px when they don't fit beside the whole title, so the title is not cut short; the actions there are their icons. **Below 1280 px** the names win the room on a project's and a cycle's header: the progress (and a cycle's dates and "Current") are for screen readers only, and Filter and Display are their icons, as List | Board is at every width (the accessible names and the filter count stay). No second header line.

## Sync indicator (#441)

One indicator, two places, never both. From 1024 px with the sidebar open it is the line in the sidebar footer. When the sidebar is out of sight, in the header card instead, right after the title and views and before the actions: the sidebar **collapsed** (any width from 1024 px), **768–1023 px** (the sidebar is an overlay) and **phone** (a drawer). The two places are chosen by CSS (`lg:hidden` on the header line while the sidebar is open), so the server renders the right one from the remembered collapse.

| Part | Spec |
| --- | --- |
| Texts | "Offline, changes will sync" (`icon/cloud-off`) and "Syncing…" (`icon/sync`, spins only without reduced motion). Nothing when synced. An error shows the offline line. Sync stopped until a reload: "Sync stopped. Reload the page." A change the server keeps refusing: see "A change that couldn't be sent" below. |
| Look | `type/small`, `text/secondary`, 28 high (`size/sidebar-item`), 8 px side padding: the sidebar line moved, not a new component. |
| Below `xl` (header) | The icon alone (a narrower header keeps its room for the title and the actions); the words stay in the DOM for a screen reader and as the `title`. "Sync stopped. Reload the page." is not drawn in the header: at every width where the sidebar is out of sight it is a line of its own under the header card. |
| Peek and overlay | While the collapsed sidebar peeks, or the overlay or drawer is open, both lines may be on the screen. |
| First sync waiting | On a new device that is told to wait for its first sync, the content card says so over the loading state, at every width: "The server is busy. Your workspace will load here when it is your turn." (`icon/sync`, not spinning, `type/small`, `text/secondary`). It goes when the answer starts to arrive (#629). The indicator still says "Syncing…". |
| A change that couldn't be sent | In place of the other texts: "Sync stopped. A change couldn’t be sent." (`icon/cloud-off`) and a small "Review change" button, in the sidebar footer and, where the sidebar is out of sight, as a line of its own under the header card (#678). |

## Filters panel

Opened by the Filter toggle: a 240 px card to the right of the main column, same height, 8 px gap; header and content cards shrink. It is its own part of the layout, not page content, and slides in from the right in 200 ms (opacity only with reduced motion). The card has 4 px padding and 1 px between its parts: a 36 px header ("Filters" in `type/header-title`, Clear filters at the right), 30 px section headers and 30 px options.

| Width | Form of the filters panel |
| --- | --- |
| ≥ 1024 | The side card beside the main column |
| 768–1023 | Overlay from the right: 300 px, 8 px from the edges, `radius/12`, level 3, on the scrim, with close and "Show N issues" |
| < 768 (phone web) | The same overlay as a 320 px drawer with 44 px rows; Filter button in the header, chips above the list, no Save view |
| iPhone app | A floating filter sheet, 8 px from the edges, with the same sections |

## Favorites (web, #699)

The sidebar lists the person's favorite issues, projects, saved views and cycles under **Favorites**, above the saved views, in their order; the section is hidden while there is none. An archived project is not listed, as elsewhere in the navigation. The star in the header of an issue, project, view or cycle page adds and removes it (also a command of the command menu there; phones have the command only). A row's menu moves it up or down or removes it, and a row can be dragged onto another. `O` then `F` opens the list to pick from. Favorites follow the person to their other devices and work offline.

## Peek, previous / next, recently viewed (web, #699)

| What | How |
|---|---|
| Peek | `Space` on the selected row of a list opens a level-3 panel (480 px, over the right of the list) with the issue: key, project, title, status, priority, assignee, labels, description, the numbers of comments and sub-issues, **Open issue** and Close. It is not a dialog: focus stays on the row, `J` / `K` move on and the panel follows. `Space` or `Esc` closes it; while its text has focus, `Space` and the arrows scroll it. Phone web has none, and the board keeps `Space` for moving a card. |
| Previous / next | An issue that is in the last list or board on screen shows its place in it ("3 / 12") with two buttons in the header, and takes `K` / `J`, however it was opened. The order is the one that was on screen, kept per tab and person; going to another issue replaces the page, so `Esc` still returns to the list. Any other issue has neither. |
| Recently viewed | The command menu lists the five issues opened last (not the open one) until something is typed. Kept per browser and person, forgotten at sign-out. |
| Copy as Markdown | In the issue's ⋯ menu and the command menu: `# KEY: Title` and the description, mentions as `@Name`. |

## Settings pages

One anatomy for every page of Settings and for project settings (`SettingsLayout`):

- **One column**, at most 760, centred in the content card. Every section stands on a surface (`surface/raised`, `shadow/card`, `radius/12`, 16 px inside), 16 px apart. A list or table of a page is in a card too.
- **The list of pages takes the sidebar's place** (`SettingsSidebar`), in the same box: dock, peek or drawer, so there is never a second bar beside the first. Top to bottom: **Back to app** (to the page the person came from, else My issues); **Workspace** (General, Members, Teams, Labels, Templates, Webhooks, Integrations); **Your account** (Profile, Preferences, Notifications, Sessions, API tokens); for owners and admins **Team settings**, one row per team; the sync indicator. Only the pages the person may open, the current one raised. Project settings keep the app's sidebar: they are reached from the project.
- **Where it applies:** `/{workspace}/settings*`, `/labels`, `/templates`, `/teams` and `/team/{id}/settings`. The last four keep their old addresses.
- **On a phone**, choosing Settings in the workspace menu leaves the drawer open and it shows the settings pages; choosing a page closes it, like any link in the drawer.
- **Beside the column**, from 1280 px, on team and project settings: links to the page's own sections ("On this page").
- **A setting** is a row: label and hint left, control at the right edge.
- **What can't be undone or takes the thing away** (archive, delete) has its own section at the end, with a secondary button in `danger/text`.

## Sidebar behavior

| Behavior | Spec |
| --- | --- |
| Resize | Drag the edge between **200 and 320 px**. The width is remembered per browser. |
| Collapse | Width 0, with a sidebar button (`icon/sidebar`) in the header. Hovering the left 8 px peeks the sidebar as a level-3 overlay. |
| Shortcut | **`⌘\`** (`Ctrl \` on Windows and Linux) to show or hide. In the README shortcut table as "Toggle sidebar". |
| Animation | 200 ms, `cubic-bezier(.2, .8, .2, 1)`; opacity only with reduced motion ([tokens](tokens.md#motion)). |
| Many views, short window | Saved views and Team views scroll together in one box between My issues and Teams, at most 30 % of the window height (96 px at the least), so Teams starts in sight under them. Teams takes the rest, scrolls on its own and keeps at least 160 px. In a window too short for that, the whole sidebar scrolls and the footer goes below the fold (#589). |

## Breakpoints (web)

| Width | Rule |
| --- | --- |
| **≥ 1920** | Nothing scales up. Issue view text column max 760 + properties 280. Board columns fixed at 300 and scroll sideways. |
| **≥ 1280** | Shell C as above. Sidebar 240, resizable 200–320. Header card 44, content card, 8 px margins and gap. |
| **1024–1279** | Same layout, sidebar 220 by default. |
| **768–1023** | Sidebar hidden by default; opens as an overlay at **level 3**: `surface/overlay` and `shadow/overlay`. Cards get 8 px margins on all sides. |
| **< 768 (phone)** | Full-bleed: no card radius or shadow, no margins. Header 48 with a menu button; the sidebar is a drawer (85 % wide, max 320) floating 8 px from the edges with `radius/12`. Rows at least 44 for touch (issue and inbox rows 56, on two lines). **List only, no board** on a touch screen (`pointer: coarse`). A narrow window with a mouse or trackpad (`pointer: fine`), which is a laptop at 200 % or 400 % browser zoom (640 and 320 CSS px), is not a phone: it keeps the board and the List / Board switch, icons only (44 px hit area, like every control below 768). Below 480 the switch leaves the header for "Layout" in the [Display panel](components.md#display-options-694), and below 768 "Mark all as seen" is its icon (`icon/mark-all`), so the page title keeps its room. Light edits only: status and comments (D-N3). |
| **Collapsed sidebar** (any width ≥ 768) | Width 0, peek on hover of the left 8 px, `⌘\` to toggle. |

## Navigation per platform

Consistent with [platform differences](../product/platform-differences.md).

| Platform | Navigation | Issue view | Board |
| --- | --- | --- | --- |
| Web, desktop | Shell C: sidebar, header card, content card | Full page; the list keeps its selection | Full board |
| Web, phone | Sidebar becomes a drawer behind a menu button | Full page | List only |
| macOS app | Sidebar in a split view, like the web | Detail pane next to the list, or its own window | Full board |
| iPad | Sidebar layout, like the Mac (D-N5) | Detail pane | Full board |
| iPhone | Tab bar: My issues, Projects, Search, Settings (D-N1) | Pushed screen | One column at a time, swipe between |

## List row columns

`list/issue-row`, 36 high, padding 16 left and right, gap 12. Left to right:

| Column | Width | Notes |
| --- | --- | --- |
| Priority | 16 | Icon |
| ID | 56 (`size/col-id`) | `type/small`, `text/tertiary`, tabular figures |
| Status | 14 | Icon |
| Title | fills | `type/body`, truncates with an ellipsis |
| Labels | up to 2 chips + overflow chip (`+n`) | Hidden first when space runs out |
| Project | 112 (72 below 1280) | My issues only: `type/small`, `text/tertiary` |
| Assignee | 18 | Avatar. Hidden in My issues (always you) |
| Date | 64 (`size/col-date`), right-aligned | `type/small`, `text/tertiary` |

Keyboard selection: a 1 px `accent/focus` inner outline following the radius, no fill. Marked for bulk edit: `surface/marked` and a checked box in the left gutter. Hover: `surface/hover`. From 768 px the row's content starts 32 px in, after the gutter that holds the checkbox, or the 6 px dot of a new assignment.

Below 768 px a row is 56 high with two lines: priority, status and title; then, under the title, the ID, assignee, due date, the first label and "+n", project, estimate and cycle, as far as they are shown and fit whole.

Groups are listed active work first (In Progress, In Review, Todo, Backlog, Done, Canceled); Done and Canceled start collapsed.

## Content inset

Inside the content card (4 px padding) every list row, group band and bar above a list has 16 px inside, so content starts 21 px from the card's edge (20 on phones) and a row's hover box 5. Surfaces (dashboard cards) start at 21 too and have 16 px inside. Documents, templates, search results and the timeline group their rows under the issue list's group band.

## Max widths

| Element | Width |
| --- | --- |
| Issue view text column (title, description, comments, Activity) | max 760; 24 from the left edge of the content card, centred in the space beside the properties from 1536 px |
| Issue view properties column | 280; from 1024 px a card (`surface/raised`, `shadow/card`, `radius/8`, 8 px padding), not split off by a divider, docked 24 from the top and the right edge of the content card |
| Team settings, project overview, initiative page | max 760, from the left |
| Board column | 300, fixed; columns are plain lanes, only issue cards are raised (`shadow/card`) |
| Command menu | 640, top at 18 % of the window |
| Toast | 360, bottom right, 16 from the card edge |
