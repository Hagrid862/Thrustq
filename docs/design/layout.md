# Layout and responsive rules

> Issue: [#17 Define responsive rules](https://github.com/Hagrid862/Thrustq/issues/17) · Figma: [Thrustq](https://www.figma.com/design/bCBodUacDyUvydVExG1ekZ/Thrustq), page "Design system" section 06, and Shell C on page "Prototype: Issue list" (dark `1:1683`, light `1:2073`)
>
> **[lurt.md](lurt.md) is the source of colors, corners and shadows.** Builds on [platform differences](../product/platform-differences.md) and [tokens](tokens.md).

## Shell C anatomy

Measured on the 1512 × 982 frame.

```
x 0          264                                              1504 1512
y 0  ┌──────────┬──────────────────────────────────────────────────┐
  8  │ top row  │ ┌ header card · 56 ───────────────────────────┐  │
 64  │ (44)     │ └─────────────────────────────────────────────┘  │
 72  │ sidebar  │ ┌ content card · 902 ─────────────────────────┐  │
     │ 264      │ │ group header 32                             │  │
     │ bare on  │ │ row 40 …                                    │  │
     │ surface/ │ │                                             │  │
974  │ bg       │ └─────────────────────────────────────────────┘  │
982  └──────────┴──────────────────────────────────────────────────┘
```

| Part | Spec |
| --- | --- |
| Frame padding | top 8, right 8, bottom 8, left 0 |
| **Sidebar** | 264 wide (`size/sidebar`), no background, tucked under the cards; side padding 12, so items are 240 wide |
| Sidebar top row | 44 high, centered on the header card: the workspace's 40 px mark and name, and the round Create issue button |
| Sidebar items | 30 high (44 for touch), 2 px apart, groups 12 apart. The current one is an accent pill that slides to the next |
| Sidebar footer | the person (picture, name, email), a link to the profile |
| Selected sidebar item | 12 px from the window edge and 12 px from the cards |
| **Main column** | fills the rest |
| Header card | 56 high (`size/header`), y 8–64 |
| Gap | 8 |
| Content card | from y 72 to 8 from the bottom |
| Both cards | 24 px corners, `surface/panel`, `shadow-soft-4`, no border |
| Content card padding | 8 on all sides |
| Group headers and rows | 32 and 40 high; the headers have 16 px corners, which follow the card's |

**Sidebar contents, top to bottom:** workspace menu and the Create issue button; "Search issues…" with a `/` keycap; then, in one box that scrolls: Inbox with the unread count, My issues with the "new" marker count, Projects, Initiatives, Documents, Insights, Members and Archive; Favorites; Saved views; Team views; one group per team, headed by its name (a link to the team's page, with "+" and settings for owners), with "Triage queue", "Current cycle" and "Cycles" when they are on, and its projects (lock icon for private); "Browse teams", and "Create team" and "Invite people" for owners. Under the box the sync indicator, which shows only "Offline, changes will sync" or "Syncing…" and **nothing when everything is synced**, and the person. While the sidebar is out of sight or shows icons only, the same indicator sits in the header card, right before the actions (#441); see [Sync indicator](#sync-indicator-441).

**Header contents (project list view):** breadcrumb team / project, lock icon if private, progress (Should: "3/7" in `text/tertiary`, issues in Done out of all issues except the Canceled ones, which are neither done nor left to do; nothing while that total is 0; read as "3 of 7 issues done"); the List | Board switch right after the breadcrumb (12 px gap, left-aligned); a spacer; Filter (`filter/toggle`), [Display](components.md#display-options-694) and the more menu on the right (the build has Create issue there). No issue total: counts are on the status group headers. **My issues** adds a small "Mark all as seen" text button left of Filter, only while there are unseen assignments. The **Inbox** (`/{workspace}/inbox`, #436) has the title, a small "Mark all as read" text button on the right while something is unread, and one flat list of rows in the content card ([components](components.md#inbox-436)). While the header card is under 896 px wide, Filter, Display and List | Board show their icons only. When filters are set, a filter chip row (36) appears at the top of the content card, above the first group. A project's Issues | Overview links follow the breadcrumb; below 768 px the header has no room for them, so they get a second line with the header's actions at its end, and the breadcrumb and search keep the first. On a page without such links, the actions go to a second line below 768 px when they don't fit beside the whole title, so the title is not cut short; "New initiative", "New document" and the documents page's "Templates" and "Deleted" are their icons there.

## Sync indicator (#441)

One indicator, two places, never both. From 1024 px with the sidebar open it is the line in the sidebar footer. When the sidebar is out of sight, in the header card instead, right after the title and views and before the actions: the sidebar **hidden or icons only** (from 1024 px), **768–1023 px** (the sidebar is an overlay) and **phone** (a drawer). The two places are chosen by CSS (`lg:hidden` on the header line while the sidebar is open), so the server renders the right one from the remembered mode.

| Part | Spec |
| --- | --- |
| Texts | "Offline, changes will sync" (`icon/cloud-off`) and "Syncing…" (`icon/sync`, spins only without reduced motion). Nothing when synced. An error shows the offline line. Sync stopped until a reload: "Sync stopped. Reload the page." A change the server keeps refusing: see "A change that couldn't be sent" below. |
| Look | `type/small`, `text/secondary`, 28 high (`size/sidebar-item`), 8 px side padding: the sidebar line moved, not a new component. |
| Below 768 px | The icon alone (the 48 px phone header has no room for the words); the words stay in the DOM for a screen reader and as the `title`. "Sync stopped. Reload the page." is not drawn in the header: at every width where the sidebar is out of sight it is a line of its own under the header card. |
| Overlay | While the overlay or drawer is open, both lines may be on the screen. |
| First sync waiting | On a new device that is told to wait for its first sync, the content card says so over the loading state, at every width: "The server is busy. Your workspace will load here when it is your turn." (`icon/sync`, not spinning, `type/small`, `text/secondary`). It goes when the answer starts to arrive (#629). The indicator still says "Syncing…". |
| A change that couldn't be sent | In place of the other texts: "Sync stopped. A change couldn’t be sent." (`icon/cloud-off`) and a small "Review change" button, in the sidebar footer and, where the sidebar is out of sight, as a line of its own under the header card (#678). |

## Filters panel

Opened by the Filter toggle: a 240 px card to the right of the main column, same height, 8 px gap; header and content cards shrink. It is its own part of the layout, not page content, and slides in from the right in 200 ms (opacity only with reduced motion). The card has 4 px padding and 1 px between its parts: a 36 px header ("Filters" in `type/header-title`, Clear filters at the right), 30 px section headers and 30 px options.

| Width | Form of the filters panel |
| --- | --- |
| ≥ 1024 | The side card beside the main column |
| 768–1023 | Overlay from the right: 300 px, 8 px from the edges, 24 px corners, level 3, on the scrim, with close and "Show N issues" |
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

## Sidebar behavior

| Behavior | Spec |
| --- | --- |
| Three ways | The sidebar button (`icon/sidebar`) in the header is a menu: **Always shown**, **Icons only**, **Hidden**. Remembered per browser. Only the person changes it: the sidebar never hides, opens or peeks by itself. |
| Icons only | A 68 px rail: Create issue first, then the pages' icons, a line per group, and each project as its prefix. A row's name comes out over the cards while it is hovered or focused. |
| Hidden | Slides under the cards and is `inert`. The cards keep 8 px from the window edge. |
| Resize | While it is shown, drag the edge between **200 and 320 px**, or use the arrow keys on it; a double click brings back 264. Remembered per browser. |
| Shortcut | **`⌘\`** (`Ctrl \` on Windows and Linux) hides it and brings it back as it was, in full or as icons. In the README shortcut table as "Toggle sidebar". |
| Many rows, short window | The rows between the search and the person scroll in one box, and the current page's row is brought into sight. |

## Breakpoints (web)

| Width | Rule |
| --- | --- |
| **≥ 1920** | Nothing scales up. Issue view text column max 760 + properties 280. Board columns fixed at 300 and scroll sideways. |
| **≥ 1280** | Shell C as above. Sidebar 264, resizable 200–320. Header card 56, content card, 8 px margins and gap. |
| **1024–1279** | Same layout. |
| **768–1023** | Sidebar hidden by default; opens as an overlay at **level 3**: `surface/overlay` with 24 px corners and the shadow of what floats. Cards get 8 px margins on all sides. |
| **< 768 (phone)** | Full-bleed: no card radius or border, no margins. Header 48 with a menu button; the sidebar is a drawer (85 % wide, max 320) floating 8 px from the edges. Rows 44 for touch. **List only, no board** on a touch screen (`pointer: coarse`). A narrow window with a mouse or trackpad (`pointer: fine`), which is a laptop at 200 % or 400 % browser zoom (640 and 320 CSS px), is not a phone: it keeps the board and the List / Board switch, icons only (44 px hit area, like every control below 768). Below 480 the switch leaves the header for "Layout" in the [Display panel](components.md#display-options-694), and below 768 "Mark all as seen" is its icon (`icon/mark-all`), so the page title keeps its room. Light edits only: status and comments (D-N3). |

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
| Project | 72 | My issues only: `type/small`, `text/tertiary` |
| Assignee | 18 | Avatar. Hidden in My issues (always you) |
| Date | 64 (`size/col-date`), right-aligned | `type/small`, `text/tertiary` |

Selected: `surface/selected` + 1 px `accent/focus` inner outline following the radius. Hover: `surface/hover`. A new assignment (My issues) has a 6 px dot in the left padding, before the priority.

Groups are listed active work first (In Progress, In Review, Todo, Backlog, Done, Canceled); Done and Canceled start collapsed.

## Max widths

| Element | Width |
| --- | --- |
| Issue view text column (title, description, comments, Activity) | max 760 |
| Issue view properties column | 280, split off by a 1 px divider (not another card), with 20 px on each side of the divider |
| Board column | 300, fixed; columns are plain lanes, only issue cards are raised |
| Command menu | 640, top at 18 % of the window |
| Toast | 360, bottom right, 16 from the card edge |
