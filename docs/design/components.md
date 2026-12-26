# Components

> Issue: [#16 Build component library in Figma](https://github.com/Hagrid862/Thrustq/issues/16) (sub-issues #33–#40) · Figma: [Thrustq](https://www.figma.com/design/bCBodUacDyUvydVExG1ekZ/Thrustq), page "Components" (`2:1604`, foundations in frame `1:89`), and section 08 on page "Design system"
>
> **Figma is the visual source; this doc is the written spec.** Names and props match the Figma components exactly. Tokens: [tokens.md](tokens.md). Icons: [icons.md](icons.md). Accessibility: [accessibility.md](accessibility.md).
>
> **The Figma file has not been updated** for the lighter redesign of 2026-12-25: cards, controls and level-3 surfaces take their edge from a shadow ([tokens](tokens.md#elevation)) where Figma still draws borders, and selected sidebar items and controls have no teal outline. The notes below describe the web build; Figma node and variant names are unchanged.

## Existing (done)

### Foundations (frame "00 foundations" `1:89`, page "Components")

| Component | Props (Figma) | Notes |
| --- | --- | --- |
| `icon/status/*` (8): backlog, todo, in-progress, in-review, done, canceled, and in code only triage and duplicate (#708) | — | 14 px, shape + `status/*` color |
| `icon/priority/*` (5): urgent, high, medium, low, none | — | 16 px, bars or the urgent square |
| `icon/*` | — | Tabler outline paths, 16 px, 1.5 px stroke. 16 in frame `1:89`, the rest elsewhere on the same page (`icon/x` `3:1794` and the icons added in #34–#39 and on 2026-12-07). Mapping in [icons.md](icons.md) |
| `avatar` (component set, `16:20504`) | Variant `Color` (`01`–`16`); `Initials` (text) | 18 px circle, `avatar/text` on `avatar/01`…`avatar/16` ([palette](tokens.md#avatar-palette)), initials `type/avatar-sm` (9, also at 20 px). The color is assigned stably per user id. Shown at 16 px in `picker/item` with 8 px initials, and at 14 px with 7 px, so two letters stay inside the circle. A person with a picture ([#700](https://github.com/Hagrid862/Thrustq/issues/700), no Figma frame) shows it instead, over the initials, everywhere the avatar is drawn; the sidebar's workspace button shows the logo. Profile and workspace settings show it at 64 px with "Upload picture" / "Change picture" and "Remove". |
| `chip/label` | `Label` (text) | 20 px pill (`radius/full`), 6 px dot + name, `border/default` edge, `type/small`, padding 6 left / 8 right |
| `chip/more` | `Count` (text, "+1") | Overflow chip after 2 labels: 20 px pill, `type/small`, padding 6 |
| `kbd` | `Key` (text) | Keycap: `type/micro`, `border/strong`, `radius/4` |
| `badge/count` | `Count` (text) | The "new" marker count |
| `sidebar/item` (component set, `2:1574`) | Variant `Selected` (`false` / `true`); `Label` (text), `Icon` (instance swap), `Badge` (bool), `Key` (bool) | 28 px. `Selected=true`: a raised `surface/raised` pill (`shadow/control`), medium `text/primary` label, `accent/text` icon; no outline. An unselected row hovers `surface/chip`, and its badge and keycap then take `surface/segment-selected` |
| `list/group-header` (component set, `16:11085`) | Variants `Collapsed` (`false` / `true`) × `State` (`default` / `hover`); `Name` (text), `Count` (text), `Status` (instance swap) | 32 px, radius 6: status icon, name, count, chevron, spacer, add. See [Issue list](#issue-list-19) |
| `list/issue-row` (component set, `16:11072`) | Variant `Cell hover` (`none` / `priority` / `status` / `assignee` / `labels`); `Priority`, `Status` (instance swap); `ID`, `Title`, `Date`, `Project name` (text); `Label 1`, `Label 2`, `More labels`, `Selected`, `Hover`, `Assignee` (bool, on), `New` (bool, off), `Project` (bool, off) | 36 px, radius 6, clipped. ID and date widths bound to `size/col-id` and `size/col-date`. Selected = `surface/selected` + 1 px `accent/focus` inner outline. See [Issue list](#issue-list-19) |

### Buttons, filter bar, segmented control (#33, page "Components" `2:1604`)

Each section on the page has a Dark card with the real component set, a Light card with an instance of every variant, a legend and usage notes. Sections: 01 `button` `3:2216`, 02 `filter/chip` `3:2420`, 03 `filter/bar` `3:2491`, 04 `segmented/segment` `3:2546`, 05 `segmented/control` `3:2622`.

| Component set | Node | Variants | Variant properties | Other properties |
| --- | --- | --- | --- | --- |
| `button` | `2:1785` | 70 | `Type` (primary, secondary, text, icon-only, icon-primary, danger, danger-text) · `Size` (default, small) · `State` (default, hover, pressed, focus, disabled) | `Label` (text), `Leading icon` (bool, default on), `Shortcut` (bool, default off), `Shortcut key` (text), `Icon` (instance swap) |
| `filter/chip` | `3:1847` | 12 | `Kind` (filter, add, overflow) · `State` (default, hover, pressed, focus) | `Field`, `Operator`, `Value`, `Label`, `Count` (text) |
| `filter/bar` | `3:1891` | 2 | `State` (filled, empty) | — |
| `segmented/segment` | `3:1953` | 16 | `Selected` (true, false) · `State` (default, hover, pressed, focus) · `Style` (icon-label, icon-only) | `Label` (text), `Icon` (instance swap) |
| `segmented/control` | `3:2135` | 10 | `Segments` (2, 3) · `Active` (first, second, third) · `Style` (icon-label, icon-only) | — (built from nested `segmented/segment` instances) |

**`button`**
- Heights bound to `size/button` (28) and `size/button-sm` (24); icon-only width bound too; radius `radius/6`. Padding 8 left / 10 right (small 6 / 8) and gap 6 (small 4), with or without the leading icon.
- On a phone (< 768) a button with text is at least 36 px tall, whatever its size, and an icon-only button (a row's "…" too) looks at least 32 px with a 44 px hit area.
- **Toggle:** a filled track. Off is `border/input` with a white knob (`surface/knob`), on is the accent; disabled is a pale track with an edge.
- `Type=primary`: `accent/button` with `accent/on-button`; hover `accent/button-hover`, pressed `accent/button-pressed`.
- `Type=icon-primary`: the same fills and states as primary, icon only (`accent/on-button` icon), 28 / 24 px square, all five states. Used for the sidebar Create issue button. In the web build `icon-primary` is not filled: it is a raised `surface/raised` button (`shadow/control`) with an `accent/text` icon, whose hover lays `surface/control-hover` over that fill.
- Secondary, text, icon-only: hover `surface/hover` (secondary: `surface/control-hover`), pressed `surface/overlay-pressed` (secondary: the translucent `surface/control-hover` without its shadow, so it never goes darker than at rest on a dialog). Secondary has no visible border: its edge is `shadow/control` and its resting fill `surface/control` (seen in dark only). On the canvas (`surface/bg`: the sidebar, the signed-out screens) `surface/hover` can't be seen, so text and icon-only buttons hover `surface/chip` there.
- Focus: a 2 px `accent/focus` ring layer, 2 px outside. Disabled: a disabled primary, secondary or danger button keeps a shape, a `surface/chip` fill with a `border/strong` edge and label, shortcut and icon in `text/tertiary`, so it can still be read. Disabled text and danger-text buttons are `text/disabled`.
- `Type=danger`: the **filled red** button for a destructive confirm, all five states in both sizes. Fill `danger/button` (hover `danger/button-hover`, pressed `danger/button-pressed`), no border, label, icon and shortcut in `danger/on-button`; focus is the usual ring layer; disabled looks like a disabled primary. Used by the destructive `dialog`.
- `Type=danger-text` (like text): the low-emphasis destructive action, label and icon bound to `danger/text` inside the variant; hover `surface/hover` like a text button (`surface/overlay-hover` on overlays), pressed `surface/overlay-pressed`. Used by the comment Delete.
- Shortcut hint (`Shortcut` on): plain `type/small` text after the label, `text/tertiary` (`text/secondary` when pressed).

**`filter/chip` and `filter/bar`**
- Chips are 24 px high (`radius/6`). `Kind=filter`: reads "Status: Todo" (glossary): `Field` (`type/small`, `text/secondary`) + `Operator` (":", `text/tertiary`) + `Value` (`type/small-medium`, `text/primary`), then a 24 px wide × segment (`icon/x`) after a 1 px `border/default` divider. `Kind=add`: the dashed "+ Filter" chip. `Kind=overflow`: the "+n" chip.
- Default: `surface/raised` with `shadow/control` as the edge; `Kind=add` keeps its dashed `border/strong` edge. Hover (filter, "+n" and "+ Filter" chips, reaction chips, and a Display property chip that is on): `surface/chip-button-hover` fill, and the filter's operator turns `text/secondary`.
- `filter/bar`: the 36 px row (`size/filter-bar`) at the top of the list (content) card, above the first group (#19). `filled`: chips, "+n", "+ Filter", a spacer, then "Clear filters" as a small text `button`. `empty`: only "+ Filter". Padding 12, gap 6.
- `filter/bar` below 768 px (#589): no "+ Filter" (the header's Filter button is enough), and no "Save view" or "Update view" on a touch screen. A chip wider than the line cuts its value with an ellipsis. Where the buttons would leave the chips less than 160 px (a zoomed desktop window), they take a second line.

**`segmented/segment` and `segmented/control`**
- The control is a tinted track (`surface/hover`), with no visible border. Selected segment: a raised `surface/segment-selected` fill with `shadow/control`, `text/primary` label. Selected + pressed uses `surface/selected`. Unselected: no fill, `text/tertiary` label; hover `surface/chip` (translucent, so it shows on the track on a page and in a dialog), `text/primary`.
- The segment's focus ring sits **inside** the segment (inset), because the control clips its children.
- In Shell C the view switcher is `Segments=2, Active=first, Style=icon-label` (List | Board). `Segments=3` exists for later use; its third segment is a neutral placeholder, not a product view.

**Usage rules**
- **At most one primary button per view.** Everything else is secondary, text or icon-only. A destructive dialog uses `Type=danger` as its one filled button.
- **Destructive actions** use the verb in the label and repeat it in the confirm ("Remove Ana", not "OK"). Glossary wording.
- **Keyboard hint:** turn on `Shortcut` when the action has a README shortcut ("Create issue `C`"). Icon-only buttons show the shortcut in their tooltip instead.
- **Icon-only buttons** always have an accessible name and a tooltip.
- **Segmented control** is a single-choice group: `radiogroup` semantics, arrow keys move between segments (see [accessibility.md](accessibility.md#segmented-control)).

### Inputs and pickers (#34, page "Components" `2:1604`)

Sections: 06 `input` · `field` `4:2998`, 07 `picker/item` `4:3242`, 08 `picker` `4:3891`. Same layout as the earlier sections (Dark card with the real sets, Light card with an instance of every variant, usage notes).

| Component set | Node | Variants | Variant properties | Other properties |
| --- | --- | --- | --- | --- |
| `input` | `4:2967` | 10 | `Type` (text, search) · `State` (default, hover, focus, error, disabled) | `Placeholder`, `Value` (text), `Filled` (bool), `Leading icon` (bool), `Shortcut` (bool, off), `Icon` (instance swap, default `icon/search`) |
| `field` | `4:2997` | 2 | `State` (default, error) | `Label`, `Hint`, `Error` (text) |
| `picker/item` | `4:3241` | 15 | `State` (default, hover, pressed, active, disabled) · `Checked` (false, true) · `Tone` (default, danger; danger only with `Checked=false`) | `Leading` (instance swap, default `icon/status/todo`), `Label` (text), `Shortcut` (bool, off), `Submenu` (bool, off), `Danger icon` (instance swap, default `icon/user-minus`) |
| `picker` | `4:3890` | 14 | `Kind` (status, priority, assignee, labels) · `State` (default, filtered, empty; labels also create, offline) | — (the query and placeholder are text overrides on the `query` layer) |

**`input` and `field`**
- 32 px (`size/input`), width 240 by default and resizable, a `surface/field` fill with a 1 px `border/input` edge all round (the 3:1 cue of the field), `radius/8`, `space/8` padding and gap, `type/body`. Sits on `surface/panel` or `surface/overlay`, never inside a hovered or selected row.
- Hover strengthens the edge to `text/tertiary`; the fill doesn't change. Focus is the 2 px `focus-ring` on the edge (offset −1 px), so the field keeps its shape. Error: a `danger/text` edge all round with a red focus ring, always with the message in `field`. In light mode `danger/text` is `#C2331F` since #35 (was `#D03A28`), so the error edge and message are slightly darker than first built; one token for errors and destructive actions (owner decision). Disabled: a `border/default` edge, a `surface/chip` fill, no shadow, `text/disabled`. The field has `shadow/control`, and every control that is typed into (textarea, the comment box) looks the same; a select is a button, below. Where the browser can (customizable `select`), a select's list is drawn like a menu.
- **Pick one value** (outside property rows): one trigger (`Select`, `SelectTrigger`, the date field), exactly the secondary button (`shadow/control`, no visible border) with a chevron, the value centred. In a table row (`quiet`: a member's role) it has no fill or shadow until hover, focus or while open. Two sizes: form (32 px, 44 on a phone) and compact (28 px, 36 on a phone) for toolbars and settings rows. A native list where the choices are few and fixed, a picker where they can be searched. No borderless "value ⌄" or pill as a select. A color is picked from swatches (a group of radios, its name in the legend), never from a list of words.
- Search: `icon/search`, placeholder "Search issues…", optional `/` keycap (`Shortcut`) while empty and unfocused. Text: placeholder "Issue title".
- `field` = label (`type/small-medium`, `text/secondary`) above, hint (`text/tertiary`) or error (`danger/text`) below. The error says what to do, e.g. "Use 2–5 letters".

**`picker/item`**
- The row of every list on `surface/overlay`: 32 px (`size/menu-item`), `radius/4` (concentric: popover 8 − padding 4), `space/8` padding and gap. Leading slot (status or priority icon, `avatar`, `dot/label`, `icon/user`), label, then the `kbd` keycap (`Shortcut`) and/or the `icon/check` (`Checked`).
- hover: `surface/overlay-hover`. Pressed: `surface/overlay-pressed`, keycap `text/secondary`. Active (the highlighted item): `surface/overlay-hover`, plus a 1 px `accent/focus` inner outline only while the person is using the keyboard (and in forced colors). Disabled: `text/disabled`. Checked is the check icon in `accent/text`, never a tint alone.
- `Tone=danger`: a real variant (renamed from `Destructive=true` on 2026-12-07). Label and icon bound to `danger/text` (disabled: `text/disabled`), same fills and states as a normal row. The icon comes from `Danger icon`; `Leading` has no effect on these variants. Set the text with `Label` on every instance: the set itself shows the shared `Label` default ("Todo") in every variant, so section 07 also has danger instances with real labels in the Dark card.
- Reused by menus and the command menu in #35 (36 px items there).

**`picker`** (the popover)
- Level 3: `surface/overlay`, `radius/8`, `shadow/overlay`, 240 wide, 4 px padding. A 32 px filter row (`icon/search` + query), a `border/default` divider, then the items.
- **status** (Backlog … Canceled, workflow order) and **priority** (Urgent … No priority last) show the current value checked. **assignee**: "Assign to me" with the `I` keycap, divider, "Unassigned", then people with avatars; lists only people who can see the project. **labels**: multi-select with check marks and `dot/label` dots.
- `filtered`: the query narrows the list and the first match is active. `empty`: one line "No results", no action. Labels only: `create` offers "Create label “…”" when nothing matches; `offline` shows it disabled with "Needs a connection" below (creating a label needs a connection, ADR 0002; applying existing labels works offline).
- Opens next to its cell or button (status `S`, priority `P`, assignee `A`, labels `L`). Status, priority and assignee close on pick; labels stay open. Keyboard and ARIA: [accessibility.md](accessibility.md#pickers).

### Menus and command menu (#35, page "Components" `2:1604`)

Section 09 `menu` (frame `7:4519`): Dark card with the real sets, Light card with an instance of every variant, usage notes.

| Component set | Node | Variants | Variant properties | Other properties |
| --- | --- | --- | --- | --- |
| `menu` | `7:4778` | 3 | `Kind` (workspace, issue, member) | — (rows are `picker/item` instances) |
| `command menu` | `7:5003` | 5 | `State` (default, filtered, step, empty, filtered-copy) | — (query text is an override; the step chip is a `command/step-chip` instance) |
| `command/step-chip` | `15:7927` | 4 | `State` (default, hover, pressed, focus) | `Label` (text) |
| `command/group` | `7:4871` | 1 | — | `Label` (text) |
| `picker/item` (extended) | `4:3241` | 15 | `Tone` (default, danger) | `Submenu` (bool, off): trailing `icon/chevron-right`; `Danger icon` (instance swap) |

**`menu`** (dropdown and context menu)
- Level 3: `surface/overlay`, `radius/8`, `shadow/overlay`, 240 wide, `space/4` padding. Every row is a `picker/item` (32 px, `size/menu-item`) with its hover, pressed, active and disabled states from #34; dividers are the same `border/default` line as in pickers.
- `workspace`: Members (`icon/users`, opens `[WS-MEMBERS]`), divider, Sign out. "Invite people" is not repeated here: it is at the bottom of the sidebar and in `⌘K` (owners). Create team and Create project are not here: they live under "+" in the sidebar and in `⌘K`. `issue` (designed for right-click or `Shift+F10` on a row and the issue view's "⋯"; the build's row and card menu is described under [Context menu of rows and cards](#context-menu-of-rows-and-cards-694), and the issue view's "⋯" holds Move to project, the relation and parent items and the three copy items): Set status `S`, Set priority `P`, Assign to… `A`, Assign to me `I` (disabled in the specimen: already yours), Add labels `L`, divider, Move to project with the `Submenu` chevron, divider, Copy issue ID (`icon/copy`), Copy link (`icon/link`), Copy prompt (`icon/sparkles`). `member` (people lists): Remove Ana; while it is disabled, the reason is a line under it too, as a tooltip does not open on touch. A role is changed with the role button on the row, so the menu does not repeat it.
- **Destructive items:** "Remove Ana" and "Sign out" are `picker/item` with `Tone=danger` (label and icon in `danger/text`, no color overrides), last behind a divider and never first. "Remove Ana" opens a confirm dialog that repeats the verb (#36). Glossary: "Remove" takes someone out of a scope.
- The first row in each specimen is the keyboard-active item (`J` / `K` or `↑` / `↓`: `surface/overlay-hover` + 1 px `accent/focus` inner outline; under a mouse the fill alone). Focus returns to the trigger on `Esc`.
- Submenu: `→` or `Enter` opens it, `←` closes it. Keycaps show the action's own shortcut.
- **Phone:** below 768 px a dropdown menu (workspace, page, filter and row menus), and on a touch screen a context menu (right-click, long press), is a sheet at the bottom of the screen over the scrim. A submenu opens inside the same sheet, under a "Back" row.
- **Sheet header:** every bottom sheet (menus, context menus, pickers, the Display, filter and other popovers, the filters panel) starts the same way (`SheetHeader`): 48 px, the title (`type/section`) at the left and a × at the right (`SheetClose`). A menu's title is the open submenu's name, else the menu's. In a menu the × is for touch only (hidden from assistive technology and out of the arrow keys' way; `Esc` and the scrim close it too). The command menu keeps its search head, which has its own close.
- **Short windows:** a menu, a picker and a popover are never taller than the room the window leaves beside their trigger. Rows keep their height; the menu, the picker's list or the popover's content scrolls.

**Search page and Find in view** (#706; **no Figma frames**, built from this guide)

- **Search page** (`/{workspace}/search`): the header with "Search" and `filter/toggle`, then in the content card a search `input` that has focus (at most 640 px wide), the filter bar, a "Projects" group (the project's glyph, its name with the matched words marked, its team or "Archived") and an "Issues" group (status icon, ID, title, the snippet under it as in the `/` search, the project name from 768 px), the count beside each group's title, rows of the issue row's anatomy (36 px; two lines and 56 px on phones) with the same columns in every group (glyph, ID or prefix, title and snippet, place), 5 projects and 50 issues at first with a secondary "Show more". With nothing typed and no filter: "Recent searches", each with a remove button, and "Clear"; without any, an empty state: "Search issues and projects" and a hint that says what can be searched. Nothing found has one next step: "Clear filters" while filters are set, else a secondary "Create issue".
- **Find in view** (`⌘F`): a level-3 bar 320 wide at the top right of the page's column, over the content: the search `input`, "3 matches" or "No matches" (`type/small`, announced) and a close `button`. `Esc` closes it and focus goes back. While the peek panel is open the bar stands left of it. Group headers are held open and say `aria-disabled`.

**`command menu`** (`⌘K`)
- 640 wide, level 3 with `radius/12`. Input row 48 px (`size/command-input`): `icon/search`, the query (`type/reading`; placeholder "Type a command or search…" in `text/tertiary`) and an `Esc` keycap. Items are `picker/item` instances set to 36 px (`size/command-item`); the list has `space/8` padding, so the `radius/4` items are concentric with the 12 px card. Groups use `command/group` (28 px, `type/small-medium`, `text/tertiary`). The footer, under a `border/default` line, shows the keys: `↑↓` Navigate, `Enter` Select, `Esc` Close. A list that scrolls ends on a whole row, never half of one (also the shortcuts sheet). When every command of a group acts on the same issue, its ID is a chip at the head of the group and is not repeated on the rows (it stays in each option's name). The keyboard shortcuts sheet has the same search head.
- Commands every page has: Create issue `C`, Create project, Create team and Invite people (owners; offline they say "Needs a connection"), Change theme… and Sign out, which signs out without asking, so only two words from the start of its title find it (`sign o…`; #586). `default`: Commands (Create issue `C`, Switch to board) and Issues (ID + title, status icon). Items are verb-first commands (glossary). `filtered`: the query "move" leaves Move to project, active, with the submenu chevron. `filtered-copy`: the query "copy" leaves Copy issue ID (active), Copy link and Copy prompt for the selected or open issue. `empty`: "No results" and the hint "Try other words.", no action.
- **Scrim:** the command menu sits on `overlay/scrim` over the whole window (specimens in the Dark and Light cards of section 09). Clicking the scrim closes it.
- **`/` search (#118):** the prototype has no frame for it. It is the `step` form of the menu with no chip: the placeholder is "Search issues…", nothing but the recent searches (#706) is listed until something is typed, only issues are listed (status icon, ID, title; an old ID shows `WEB-9`, the title and "moved to API-7" in `text/tertiary`; a match only in the description or a comment shows the snippet there instead, "Comment: …" for a comment, below the title and ID matches (#131)), at most 20 (with more, "See all N results" follows and opens the search page), and `Esc` closes. **Matched words (#460; no Figma frame, built from this guide):** the typed words are marked in the title and in the snippet with a `<mark>` in `accent/text` and semibold, no fill (the browser's yellow is cleared) and no motion. Accents and case don't matter (`lodz` marks "Łódź"); one-letter words next to longer ones are not marked; the ID, "Comment:" and the "moved to" line are never marked. The same step opens from "Search issues `/`" in the menu, with the chip.
- `step` (nested): picking Move to project replaces the list with the projects (Triage, Web app, API) and puts a `command/step-chip` in the input; the placeholder becomes "Find a project…" and the footer says `Esc` Back. The chip is a button (accessible name "<step name>, back") with the step name and an `icon/x`: clicking it goes back one step, and so do `Esc` and `Backspace` on an empty query; at the first level `Esc` closes. Chip states: default `surface/overlay-hover` with `text/secondary`, hover and pressed `surface/overlay-pressed` with `text/primary`, focus the 2 px ring with a 2 px gap; `radius/4`, `type/small-medium`. The confirmation that follows names both IDs (glossary, "Move").
- Keyboard and ARIA: [accessibility.md](accessibility.md#menus-and-command-menu).

### Feedback (#36, page "Components" `2:1604`)

Section 10 `feedback` (frame `7:5398`): Dark card with the real sets, Light card with an instance of every variant, usage notes.

| Component | Node | Variants | Variant properties | Other properties |
| --- | --- | --- | --- | --- |
| `toast` | `12:5430` | 3 | `Kind` (message, action, rollback) | — (text and icon are overrides) |
| `dialog` | `12:5464` | 2 | `Kind` (confirm, destructive) | — (title, body and buttons are overrides) |
| `tooltip` | `12:5465` | 1 | — | `Label` (text), `Shortcut` (bool, on) |
| `skeleton/row` | `12:5487` | 3 | `Title` (long, medium, short) | — |

**`toast`**
- Level 3: `surface/overlay`, `radius/8`, `shadow/overlay`. Every toast has a small "Dismiss" × after its action (`Esc` on a focused button does the same). 360 wide, min 40 high, `space/8` and `space/12` padding, `icon/check` or `icon/alert-triangle` (16) + `type/body` text.
- `message`: confirmation ("Invitation link copied", "Prompt copied"); the check icon stays `text/secondary` (no accent: teal is never a status). `action`: confirmation plus one small text `button` ("WEB-43 created", "Open"). `rollback`: an optimistic change that was refused; it names the issue and the reason ("Couldn’t save WEB-42: you no longer have access."), with the alert icon bound to `danger/text` inside the `rollback` variant. No exclamation mark, no blame (glossary).
- **Bottom-right** of the window, 16 from the content card edge (bottom-left would cover the sidebar footer and the sync indicator). Shown 4 s (6 s with an action), paused on hover and focus, newest on top, at most 3. `role="status"`; only a rollback that needs action uses `role="alert"`.

**`dialog`**
- Level 3 with `radius/12`, 400 wide, `space/24` padding, on `overlay/scrim` (specimens in section 10, both modes). Title (`type/section`) is a question naming the object ("Make Web public?", "Remove Ana?"), body (`type/reading`, `text/secondary`), buttons right-aligned: Cancel (secondary) then the confirm button.
- `confirm`: primary button "Make public". `destructive`: the confirm button repeats the verb and the name ("Remove Ana", the filled red `button` with `Type=danger`) and the body states the impact with numbers ("Ana will lose access to 3 private projects. 12 issues will be unassigned."). Never "OK", "Yes" or "Submit" (glossary).
- Focus is trapped and returned to the trigger. `Esc` cancels.
- **One frame for every dialog** (`DialogPopup`): the title is `type/section` at the top left, a × "Close dialog" sits in the top right corner (last in the tab order), and on a phone the dialog is a bottom sheet 8 px from the edges. A footer has no "Close" or "Done" that only repeats the ×. The one exception to the × is a dialog that must be answered (a refused change).
- A form dialog that can outgrow the window (Create webhook, Create token, Create team, Create project, Invite people, New initiative, New template, Import CSV) keeps its title and its footer in place; what is between them scrolls. A refused submit scrolls its first problem into view, and in "Create webhook" picking "One team" scrolls the team select into view.
- A dialog opened over the sidebar drawer, the filters drawer or another dialog has its own scrim, so what is under it dims.
- Only the submit in a dialog's footer is primary. A section's own save inside a dialog (the cycle description) is secondary, like one on a page.

**`tooltip`**
- Level 3 (`surface/overlay`, `shadow/overlay`, `radius/6`), `type/small` label and the boxed `kbd` when `Shortcut` is on: "Create issue `C`". The same words as the button and the command menu. After 400 ms on hover or at once on keyboard focus; `Esc` hides it. Every icon-only button has one.

**`skeleton/row`**
- 36 px (`size/row`) in a level-1 card (`space/6` padding, `radius/12`): a status disc, ID bar, title bar (140, 220 or 320), date bar in `surface/skeleton` (about 1.5:1 on the panel). Shown only while a first load has no cached data (never a spinner, never for cached data).
- Motion: a soft highlight sweeps across the bars (1.4 s, linear). With `prefers-reduced-motion` there is no shimmer: the bars are static. The list is `aria-busy="true"`, the bars are `aria-hidden`.
- Keyboard and ARIA: [accessibility.md](accessibility.md#feedback).

### Shared patterns of pages (code, no Figma frame)

- **One selected style:** a switch between views and the tabs of a page ("Issues | Overview", an initiative, Insights, a kept list) look the same: a `surface/hover` track with the current item raised on it (`surface/segment-selected`, `shadow/control`; an outline in forced colors). Tabs stay links with `aria-current`; a switch stays a radio group.
- **A choice that is one of a few** (chart, group by, dashboard): the compact pick-one trigger "Label: Value" that opens a menu with one checked item. On a phone the label stands over the value in a 44 px trigger, so two can share a line without cutting either.
- **A setting** is a row with its label (and hint) at the left and its control at the right edge; the control is the compact pick-one trigger, a toggle or a text button.
- **Row actions:** what is used often stays visible, the rest (and everything destructive) is in a "…" menu named "More for …".
- **Phone header:** one row where the title keeps at least 72 px; a page's pages (tabs) get the second line. Its actions are ghost icons.

### Board card and column (#37, page "Components" `2:1604`)

Section 11 `board` (frame `12:5632`): Dark card with the real sets, Light card with an instance of every variant, usage notes.

| Component set | Node | Variants | Variant properties | Other properties |
| --- | --- | --- | --- | --- |
| `board/card` | `12:5752` | 6 | `State` (default, hover, selected, focus, dragging, ghost) | `Due date`, `Sub-issues`, `Comments` (bool, default on) with `Due`, `Sub-issue count`, `Comment count` (text); priority, ID, title, avatar and label chips are overrides |
| `board/column` | `12:5954` | 3 | `State` (default, drop-target, empty) | — (status icon, name and count are overrides) |

**`board/card`**
- Level 2: `surface/raised`, `shadow/control` and no visible border or light edge (in both modes), `radius/8`, 284 wide, `space/12` padding, `space/8` gap. Row 1: `icon/priority/*`, issue ID (`type/small`, `text/tertiary`), spacer, `avatar`. When the issue has an open blocker (not Done or Canceled, P15) the `icon/blocked` mark (14 px, `text/secondary`, name "Blocked by an open issue") sits between the spacer and the avatar (#429). Then the title (`type/body`, `text/primary`).
- **Under the title, at most two rows.** Row 1 (`details`): due date (`icon/calendar` + "Dec 12"), sub-issues (`icon/subtask` + "2/5", done of total) and comments (`icon/message` + "3"), each only when set (`Due date`, `Sub-issues`, `Comments`), 14 px `text/secondary` icons with `type/small` `text/tertiary` text, `space/12` apart. Row 2: up to 2 `chip/label` instances (+ `chip/more`). Both rows are one line and clip: whatever doesn't fit is not shown (no third row, no wrapping). The column specimens show cards without a due date, and with comments only.
- `hover`: `surface/chip-hover` and `shadow/raised` (`surface/hover` is only 1.02:1 on `surface/raised` in dark). `selected` (keyboard selection, arrow keys): the 1 px `accent/focus` inner outline, the same mark as the selected list row. A card with a priority keeps its wash on `surface/raised` (over `surface/selected` the `text/tertiary` of the card would be under 4.5:1); a card without a priority, and a marked one, take `surface/selected`. `focus`: 2 px `accent/focus` ring outside. `dragging`: lifted to level 3 (`surface/overlay`, `shadow/overlay`), no tilt. A card picked up with the keyboard stays inside its column, so it takes `shadow/raised` (the larger shadow was cut off there) and the `accent/focus` inner outline. `ghost`: a dashed `border/strong` slot where the card left.

**`board/column`**
- 264 to 300 wide, following the room the board has, so the column cut by the right edge shows a clear part and never a sliced avatar. A plain lane (no fill, no border) on the content card, `space/8` padding and gap, 12 px between columns. Header 32 px: status icon (14), status name (`type/body-medium`), count (`type/small`, `text/tertiary`), small icon-only add `button`.
- **Scrolling:** the cards scroll under the header. The scroll area reaches past the column into the space between columns (10 px left of the cards, 18 px right of them), so no shadow or focus ring is cut and the scrollbar has a gutter it never leaves: an overlay bar floats in it, a classic bar takes its room from it. A card is always the column less 16 px. A shadow fades over the last 6 px on the left instead of ending at a line.
- `drop-target`: quiet: the lane in `surface/selected` and a 2 px `accent/focus` insertion line between cards, no outline. `empty`: "No issues" (glossary) as a line of `text/tertiary` with no box, no action.
- Columns follow the workflow order, Backlog → Canceled (glossary: status names, never "column" or "lane" in the UI; "Board", never "kanban").

**Interaction**
- Mouse: drag a card to another column or position; dropping in another column changes the status (optimistic).
- Keyboard: `↑` `↓` move the selection between cards, `←` `→` between columns, `Enter` opens the issue, `Space` picks the card up, arrows move it, `Space` drops it, `Esc` cancels. `S`, `P`, `A`, `L`, `I` work on the selected card as in the list. Moves are announced ("Moved to In Review"). Details: [accessibility.md](accessibility.md#board).

### Issue view blocks (#38, page "Components" `2:1604`)

Section 12 `issue view` (frame `12:6396`): Dark card with the real sets and the assembled page, Light card with the assembled page and an instance of every variant, usage notes.

| Component set | Node | Variants | Variant properties | Other properties |
| --- | --- | --- | --- | --- |
| `issue/title` | `12:6415` | 4 | `State` (default, hover, focus, empty) | — (the text is an override) |
| `issue/property` | `12:6440` | 4 | `State` (default, hover, pressed, focus) | `Name`, `Value` (text), `Leading` (instance swap) |
| `issue/properties` (component) | `12:6454` | 1 | — | — (5 `issue/property` rows, a read-only Created by row and a Labels row) |
| `issue/description` | `12:6501` | 3 | `State` (default, empty, editing) | — |
| `issue/sub-issue` | `15:10612` | 3 | `State` (default, hover, focus) | `Status` (instance swap), `ID`, `Title` (text) |
| `issue/sub-issues` (component) | `15:10669` | 1 | — | — (header with progress and Add sub-issue, 3 `issue/sub-issue` rows) |
| `issue/comment` | `12:6578` | 3 | `State` (default, hover, editing) | `Edited` (bool) |
| `issue/composer` | `12:6612` | 3 | `State` (default, focus, filled) | — |
| `issue/activity` (component) | `12:6613` | 1 | — | `Text`, `Time` (text) |

- **Layout:** main column up to 760, properties column 280, 40 apart. From 1024 px the web build draws the properties column as a 301 px card (`surface/raised`, `shadow/card`, `radius/12`), 20 from the main column, and centres the two together. The main column holds, top to bottom: the header row, the title, the description, Sub-issues, Activity and the composer. The assembled page is in the Dark and the Light card. Not drawn yet (recorded for #20): the layout below 1024 px and the page loading skeleton.
- **Header row:** the issue ID (`type/small`, `text/tertiary`), a spacer, a secondary small `button` "Copy prompt" (`icon/sparkles`) and an icon-only small `button` "⋯" (`icon/more`, accessible name "More") that opens the issue `menu` with Copy issue ID, Copy link and Copy prompt. The same actions are in `⌘K`. Relations (#429, P15) added four items between Move to project and the copy actions, "Mark as blocked by…", "Mark as blocking…", "Relate to…" and "Mark as duplicate of…" (`icon/blocked`, `icon/link`, `icon/arrow-merge`), each continuing in the command menu, in the step of its action. Sub-issues (#451) added "Set parent…" (`icon/corner-left-up`, continues in the step "Parent", only while the issue has no sub-issues) and "Remove parent" (`icon/unlink`, only while it has a parent) in a group of their own after the relation items; the same two are in `⌘K`, found by the start of their titles only. Below 384 px "Copy prompt" is its icon (the name stays), so "⋯" keeps its place on the line.
- **`issue/title`:** `type/issue-title`, placeholder "Issue title". `Enter` saves and `Esc` restores; both leave the field for its heading, from where `Tab` goes on (#586). What was typed is also saved when the field leaves the page with the person in it, as on the browser's Back (#689). Hover a 1 px `border/default` edge, no fill (only where it can be edited); focus a 1 px `accent/focus` ring. The hover box is flush with the column edge (the ID and the other sections), so the text sits **8 px inside** it (#423, decision P18; #373 found it flush in the build).
- **`issue/property` / `issue/properties`:** 32 px rows (`size/menu-item`): Status, Priority, Created by, Assignee, Labels (chips wrap), Project, Cycle (a picker row with `icon/refresh`, only while the team has cycles on or the issue is in one; no Figma frame, [#426](https://github.com/Hagrid862/Thrustq/issues/426)), Estimate (`icon/triangle`, only while the team uses estimates; no Figma frame, [#702](https://github.com/Hagrid862/Thrustq/issues/702)), Due date (`icon/calendar`). Each editable row opens its picker (`S`, `P`, `A`, `L`, `⇧D`; the due date opens the [date picker](#dates-properties-and-page-sections), Project the project picker, with the project's icon in the row and in the list). Hover `surface/chip-hover`, pressed `surface/selected`, focus an inset 2 px ring. **Created by** sits directly above Assignee and is read-only: a plain row (not an `issue/property`), 14 px avatar and the name in `text/secondary`, no hover or focus. Avatars in the 14 px slot have 7 px initials. Empty values: "Unassigned", "No priority", "No due date".
- **`issue/description`:** Markdown body (`type/reading`) inset **8 px** like the title (#423), placeholder "Add a description…" (the same 8 px). `editing` is the same framed Write/Preview editor as the comment box, with "Attach a file" and "Done" in its footer, min height 120. It autosaves when focus leaves the field, on `⌘Enter` and after a second without typing, silently; `Esc` leaves the field and keeps the text. Left by a press elsewhere, the editor gives way to the text once that press is over, so nothing moves under the pointer and what was pressed gets pressed ([#689](https://github.com/Hagrid862/Thrustq/issues/689)). A pull never changes the text while you are in the field. A conflicting edit by someone else keeps your text as a draft (ADR 0002, #107): a notice above the description, `surface/raised` with `shadow/card`, says "Ana changed this description while you were editing. Your version is kept as a draft." with a small secondary "Compare", a small primary "Use mine" and a small text "Discard". Compare opens the two texts line by line (− only in the issue, + only in the draft, a sign and a hidden label as well as a tone); Compare and Use mine wait until the other person's text is in the copy. While a draft exists the field edits the draft. Built from this text, not compared with the Figma file (the plugin was not connected).
- **Document text (#710; no Figma frame):** the same editor, made for a long text. The source is in the monospace face; the box grows with it and keeps its 1 px edge, which turns `accent/focus` while typing (the ring stays in forced colors); the Write / Preview / Done row is stuck to the foot of the window over a hairline. Opening it doesn't scroll the page. A table in a description or a document is as wide as the column.
- **Documents (#710; no Figma frame):** a row has the icon, the title, on a wider screen the first line of the text (`type/small`, `text/tertiary`, decorative), and who edited it when; a sub-document has a corner mark before its icon. The document's icon is a 40 px `surface/chip` tile over the title. "New document" opens a searchable `picker`, each team followed by its projects.
- **`issue/sub-issues`** (Should): header "Sub-issues" (`type/header-title`), the progress "1/3" (done of total, `type/small`, `text/tertiary`) and a small text `button` "Add sub-issue" (`icon/plus`); rows are `issue/sub-issue`: 32 px, status icon, ID (`size/col-id`, `text/tertiary`), title (`type/body`, truncates); hover `surface/hover`, focus an inset 2 px ring; `Enter` opens the sub-issue. Same project, one level (scope). Built in #203 from this text, not compared with the Figma file (the plugin was not connected). Progress counts Done only (not Canceled). Rows are oldest first. "Add sub-issue" opens a title field in the block (`Enter` creates a Backlog sub-issue in the parent's project and keeps the field for the next one, `Esc` or leaving it empty closes it; offline it queues); no dialog. A sub-issue has no block: a line "Sub-issue of" + the parent's status, ID and title, a link to the parent, sits above its title. A second small text `button` "Add existing issue…" (`icon/subtask`, #451; **no Figma frame**, built from this text) sits next to "Add sub-issue" and continues in the command menu, in a step "Sub-issue" with the issue search (the `/` search's results): it lists only the issues that can be a sub-issue here (same project, no sub-issues of their own, not a sub-issue already, never the issue itself); picking one sends `issue.set_parent` with this issue as its parent. It is `aria-disabled` while sync cannot change anything, and not drawn at all where there is no command menu.
- **`issue/relations`** (P15, #429; **no Figma frame**, built from this text and the `issue/sub-issues` rows): under Sub-issues, a section "Relations" (`type/header-title`) that shows only while the issue has a relation the person can see. Inside it a group per way the issue is related: "Blocked by", "Blocks", "Related", "Duplicate of" and "Duplicated by" (the other end of a duplicate), each a `type/small` `text/tertiary` heading (level 3, inset 8) over rows like `issue/sub-issue` (32 px: status icon, ID, title, one link; 44 on phones) followed by an icon-only small `button` (`icon/x`, name "Remove relation: blocked by WEB-7") in the tab order. A relation to an issue the person cannot see is not listed, and the remove button is missing while sync cannot change anything or when either issue's project is archived. Removing sends `issue_relation.remove` with the row's own columns and moves focus to the next remove button, then the one before, and to the "⋯" menu when none is left. It is added from `⌘K` or the issue menu, not from the block. Built in #429.
- **Relation commands** (`⌘K` and the issue menu, #429): "Mark as blocked by…", "Mark as blocking…", "Relate to…", "Mark as duplicate of…". Each is a nested `step` with a search (the `/` search's own results: status icon, ID, title) that leaves out the issue itself and issues of archived projects; an issue already related that way reads "Current" and does nothing. Found only by the start of their titles (`titleStartOnly`), so a word of an issue's title never puts them first. Picking sends `issue_relation.add`; "Mark as duplicate of…" sends `issue.mark_duplicate` instead, the relation and the Duplicate status in one (#708). From the issue menu the step opens as the `/` search does, with no chip.
- **`issue/comment`:** each thread is a card (`surface/raised`, `shadow/card`, `radius/12`, padding 4), so what people wrote stands apart from the plain activity lines. A comment is a row (padding 8, gap 12): an 18 px avatar, then a column (gap 4) with the header (name, relative time, "edited" (`Edited`)) and the Markdown body. Edit (`Type=text`) and Delete (`Type=danger-text`) are small buttons shown on hover and keyboard focus, only for the author. `editing` shows the field with "Save comment" and "Cancel". Delete asks to confirm with the verb (dialog, #36).
- **`issue/composer`:** "Add a comment…" and a primary "Comment" button, disabled while empty. `focus` has the ring, `filled` enables the button. As built it is one box drawn as a `field`: the text, then a footer row with Write / Preview on the left and attach, Cancel (where there is something to cancel) and the button on the right. The comment being edited, a project's description and a status update use the same box.
- **A field that is not ready yet** (title, description, composer; [#659](https://github.com/Hagrid862/Thrustq/issues/659); **no Figma frame**, built from this text): after a page load the copy kept on the device shows before the session is confirmed, and takes no changes until then ([sync protocol](../architecture/sync-protocol.md), decision 34). Nothing changes on a page nobody touches. While the person is in such a field (or has clicked the description), a `type/small` line in `text/secondary` under it says "Not ready yet. Still checking your session.", or, without a connection, "Not ready yet. Waiting for the connection." (the composer says it next to Comment). Under the title and the description the line hangs in room that is always kept for it (a margin under each), so nothing moves when it comes or goes and it lies on nothing. If they typed or pasted before the field was ready, then once it is, the line says "Your text wasn’t added. Type it again." until they type there or leave it, also when they had already gone on. When sync has stopped until a reload, the fields are read-only and the same line says "Sync stopped. Reload the page to continue." while the person is in one ([#671](https://github.com/Hagrid862/Thrustq/issues/671)). The line is also said in the shell's polite region. An archived project's fields don't have it: they are read-only for good.
- **Editor tools** ([#698](https://github.com/Hagrid862/Thrustq/issues/698); **no Figma frame**, built from this text). In every Markdown editor:
  - **Formatting toolbar:** only while text is selected; on a touch screen it is a row of the editor's frame, under the text, so it covers nothing, and it wraps to a second line where its buttons do not fit (none is scrolled out of sight). A level-3 panel 40 px above the selection (below it on touch screens, where the system menu stands above, and where the window has no room), with small icon buttons: Heading, Bold, Italic, Strikethrough, Code, Link, Quote, Bulleted list, Numbered list, Task list, Code block. A press keeps the focus and the selection. A block button on lines that already are that block takes it off (Code block takes the fences off the block the selection is in). On quoted lines a heading or list mark goes inside the quote.
  - **`/` menu:** `/` at the start of a line or after a space lists Heading 1 to 3, Bulleted, Numbered and Task list, Quote, Code block, Divider, Table, Collapsible section, Mention a person, Link an issue and Emoji, filtered by the words typed after it. It looks and works like the mention picker.
  - **`#` picker:** `#` and at least one character lists up to 8 issues (the command menu's search over the local copy: title, ID, description, comments; a query with a space matches title and ID only, and one that starts with a digit ends at a space), each with its status icon; picking one writes its ID (`WEB-42`). `# ` with a space is a heading.
  - **`:` picker:** `:` and at least two characters lists up to 8 emoji (the GitHub names); picking one, or typing the closing `:` of a whole name, puts the emoji itself in. Stored text holds the character, not the name.
  - `#`, `:` and `/` do nothing inside code. Their lists open as the text is typed, not when the caret moves or the field is focused beside one already there, so `Enter` there stays a new line.
  - **Keys:** `⌘⇧X` strikes through, beside `⌘B`, `⌘I`, `⌘E`, `⌘]`, `⌘[`.
- **Rendered Markdown past GFM** (#698; the native apps render the same stored text):
  - **Task boxes** can be ticked in the description (by anyone who may edit it, not while a draft of it exists), in one's own comments and in the editor's preview. A tick changes that one character of the text and saves as an edit does.
  - **Collapsible sections:** a line `+++ Title` opens one and a line `+++` closes it, as Linear writes them; they nest. It is a `details` element, closed at first. A marker with no partner shows as typed.
  - **Issue IDs:** `WEB-42` of an issue the person can see is a link: status icon and ID in `accent/text` on `surface/raised`, the title on hover. In code and in links it stays text.
  - **Code:** a fence that names a common language is coloured: comments `text/tertiary` italic, strings `danger/text`, numbers `text/secondary`, keywords `accent/text` medium; in a `diff`, added lines `accent/text` and removed `danger/text`.
- **Attachments** ([#701](https://github.com/Hagrid862/Thrustq/issues/701); **no Figma frame**, built from this text). Files go into the description, a new comment, a comment being edited and the create dialog's description, by paste, by drop, by a small paperclip icon button "Attach a file" and by "Attach a file" in the `/` menu (up to 10 at once). The paperclip stands under the description (right-aligned, the one button of that area), in the comment box's footer and, while a comment is edited, in the row with Save. In the create dialog it stands before "Create issue" once the details are open. While a file is sent, the line "Attaching a file…" stands under the field, typing goes on, and sending, saving or creating waits for it. The file is put as Markdown in a paragraph of its own where the caret was. An attached image renders in place (`radius/6`, at most 480 px high, never wider than the text) and opens in a new tab on a press; any other file is a link that downloads it. Images from anywhere else stay links.
- **Mention picker and mention chip** (P8, P9, #438; **no Figma frame**, built from this text and the `picker/item`): typing `@` in a Markdown editor (the description, a comment, a comment being edited, the create dialog's description) opens a list at the line of the `@`, below it or above it where the window has no room (the comment box sits at the foot of the page). It is a level-3 `surface/overlay` panel, `radius/8`, 4 px padding, 360 px wide (so an e-mail fits beside a name), with one `picker/item` per person: a 16 px avatar, the name and, in `text/tertiary`, the e-mail. The first person is active (the 1 px `accent/focus` inner outline of the picker items). It lists only the people who can see the issue (the assignee picker's list, so nobody outside a private project), filtered by what follows the `@` (name, then e-mail, ignoring case and accents; at most 8 shown). The `@` counts only at the start of a line or after white space or an opening bracket, so an e-mail address is not a mention; the query may hold a space ("Ada Lo"). Focus stays in the field. `↓` and `↑` move (wrapping), `Enter` writes `[@Name](mention:<user id>)` and a space and puts the caret after them, `Esc` closes only the list (it stays closed until another `@`; the next `Esc` is the editor's own), a click picks too and does not take focus. `⌘Enter` still sends; `Tab` still moves focus and closes the list. No list in a read-only field, in preview or while an input method composes; nobody matches, no list. In the field the Markdown stays as written. A rendered mention is a **chip**: `@` and the person's current name, `font-medium` in `accent/text` on `surface/selected`, `radius/4`, 4 px side padding, inline with the text; it is not a link and not focusable, and its accessible name is its text ("@Ada Lovelace", "@Unknown person"). Built from this text, not compared with the Figma file.
- **`issue/activity`:** avatar, past-tense text, relative time. The section label is "Activity" (never history). Entries are never edited; comments share the chronological stream, **oldest first**, with the composer at the bottom. Everything that can be done to a comment, editing and deleting your own included, is in its "…" menu; under the description, "Add reaction" and "Attach" share one row. The specimen reads: Ana created WEB-42 (Yesterday), Ana changed status to In Progress (2 h ago), Ben Lee's comment (25 min ago), Ana Kowalska's edited reply (5 min ago).
  Built in #125 (`IssueActivity`, wording in `lib/issue/activity-text.ts`, the thread in `lib/issue/activity.ts`): one `type/body` line in `text/secondary` (the name is part of the sentence), the time right-aligned in `type/small`, on an 18 px avatar, in a 32 px row (padding 6 / 8, gap 12); the heading "Activity" (`type/header-title`) is visible. Entries are made from the local copy, so a sentence can differ between two people: a move shows a project's name and ID only when the person holds the reference for it (`activity_event_ref`, which a pull sends only for projects they see) and otherwise says "another project". `comment_created` and `comment_edited` entries are not drawn (the comment shows itself, with "edited"); `comment_deleted` is. Changes made offline show their entry after the push, when the next pull brings it. `mutationActivityKinds` (shared) lists the kinds each mutation writes, and a test walks the mutation registry to check every one has a sentence. A long thread ([#610](https://github.com/Hagrid862/Thrustq/issues/610)) puts its oldest 100 and newest 50 rows in the page at once and the rest in steps, with `aria-busy` on the list until the last is in (all at once in a browser without scroll anchoring) ([performance](../guides/performance.md#a-long-activity)). Not compared with the Figma file (plugin not connected).
- **Avatars** match the pickers: Ana Kowalska "AK" on `avatar/01`, Ben Lee "BL" on `avatar/02`.
- Keyboard and ARIA: [accessibility.md](accessibility.md#issue-view).

### Dates, properties and page sections

No Figma frames; built from this text.

- **Date field** (every date in the app; the browser's own date input is not used): a button that opens a `picker` with ready-made days ("Today · Dec 12") and takes a typed one ("fri", "dec 31", "in 2 weeks"; for past dates "yesterday", "2 weeks ago"). A date reads "Dec 12", and "Dec 12, 2027" in another year, everywhere. In a form it is drawn as a `field`; in a property list it is a row value; in a dialog's chip row it is a chip. The row "No date" (named for its field) is offered only where the date can be empty. A snooze lists the ready-made times, each a filled 36 px row (`surface/chip`, `radius/8`) with a clock, then a date field and a time picker side by side.
- **Property list** (the issue page, a project's overview, an initiative): quiet rows as in `issue/property`, each opening a picker, never a form of selects. The names keep their column at every width (36 px rows on a phone), and the list is a card (`surface/raised`, `shadow/card`, `radius/12`) above the text below 1024 px and beside it from there. Icon and color are one row, "Icon", that opens a grid of icons and a row of swatches. On a phone (< 768) the card is closed: one 36 px "Properties" row with a chevron and a short summary (an issue: status, priority, assignee; a project or an initiative: health and progress) that opens the labelled list, so the description is on the first screen. A picker's key opens it too.
- **Sections of a page** (Initiatives, Milestones, Updates, Documents, Projects, Sub-initiatives): the title (`type/header-title`, the style of the issue page's "Activity" and "Sub-issues"; settings and overview pages use it too) with the button that adds on its right; while there is nothing, a compact [empty state](#empty-and-error-states-39-page-components-21604) holds the button instead. A form to add appears only after the button is pressed.
- **List card:** the rows of a section on one `surface/raised` card (`shadow/card`, `radius/12`), each with the thing's icon and name, its health and progress bar, and a "…" button.
- **"…" menu of a row or card:** edit and remove live there, the destructive item last in `danger/text`, and it asks before it acts. No bare red text in a row or a header.
- **Project settings:** what can't be changed (the prefix) is plain text, not a field, and a setting's explanation comes before its control.

### Empty and error states (#39, page "Components" `2:1604`)

Section 13 `empty and error states` (frame `12:6982`): Dark card with the real sets, Light card with an instance of every variant, usage notes.

| Component set | Node | Variants | Variant properties | Other properties |
| --- | --- | --- | --- | --- |
| `empty/state` | `12:7021` | 4 | `Kind` (project, my-issues, no-results, no-team) | — (text and action are overrides) |
| `error/page` | `12:7046` | 4 | `Kind` (not-found, link-expired, invite-only, app-error; three more in code only) | — |
| `sync/indicator` | `12:7064` | 3 | `State` (offline, syncing, synced) | — |

**`empty/state`**
- **One anatomy everywhere:** a glyph on a 48 px `surface/chip` tile (`radius/12`, the 20 px icon of the page, decorative), a short title without a period (`text-body-medium`, `text/primary`), one line of hint (`text/tertiary`) and, where there is an obvious next step, one primary button with a "+" whose label never collapses, on a phone either. It fills the content card (under the filter bar, what is left of it) and centers on both axes. No illustration. Search (nothing typed, nothing found), Insights with no issues and the command menu use the same title and hint.
- **Inside a section of a page** it is one row, not the big block: a surface (`radius/12`, `surface/raised`, `shadow/card`, at least 48 high) with the icon, "title · hint" (the hint on its own line on a phone) and the action at the right; on a phone the button goes under the text.
- **A fresh workspace** whose page would show a nearly empty table says what to do next in that row, under the table ("Only Triage projects so far", "One team so far", "It's only you so far", "No dates yet").
- Triage: "Nothing to triage". `project`: "No issues yet" + Create issue `C`. `my-issues`: "Nothing assigned to you" (no action, owner decision). `no-results`: "No issues match these filters" + Clear filters. `no-team`: "You're not in a team yet", hint: ask an owner to add you (no dead-end form). Board columns keep their own one-line "No issues" (#37). The texts are in `empty-state.tsx`.

**`error/page`**
- **Two dead ends.** Outside the app (a broken or expired link, an invitation that can't be used, an address that is no page at all): the sign-in layout with its panel and, left aligned in the form column, the glyph tile, the title as the `h1` (`type/issue-title`), one body line and the primary action as wide as the column (44 high below 1024 px), 24 px apart.
- **In place of a page** (not found inside the shell, app error): sized and spaced like `empty/state` (title `text-body-medium`, hint `text/tertiary`, a button as wide as its label), centred; the title is still the `h1`.
- The shared "Not found" page: title "Not found", body "This page doesn't exist, or you don't have access to it.", action Go to My issues. The same page for a missing page and for no access, so private projects don't leak; an address of a workspace the person isn't in (or that doesn't exist) shows it in place of the whole window, once the server has said so (offline and failed requests don't). Never "Access denied", "Forbidden" or "You don't have permission" (glossary).
- `link-expired` (sign-in): "This link has expired, send a new one." + Send a new link. `invite-only`: "Thrustq is invite-only for now. Ask someone to invite you." (no action). `app-error` (`15:10790`): the generic app error page, title "Something went wrong", body "Reload the page to try again.", action Reload; queued changes stay in the local queue. Calm and plain: no "Oops", no exclamation marks, no error codes.
- In code only, no Figma frame yet (#580), centered in the window like `app-error`, in place of a workspace's pages when there is no local copy to show: "Can't open your local copy" + Try again, "Local copy removed" + Reload, "Thrustq was updated" + Reload.

**`sync/indicator`**
- Sidebar footer, 28 px (`size/sidebar-item`), and, while the sidebar is out of sight, the header card (#441). Two texts: "Offline, changes will sync" (`icon/cloud-off`) and "Syncing…" (`icon/sync`, spins only without reduced motion), and, only when sync has stopped until a reload, "Sync stopped. Reload the page." (`icon/cloud-off`; where the sidebar is out of sight, a line of its own under the header card instead of the header indicator; disabled online-only actions say the same, and so does the create issue form, under its buttons, and Create issue or `C` in a toast; [#671](https://github.com/Hagrid862/Thrustq/issues/671)), `type/small`, `text/secondary`. `synced` renders nothing: no wording, no "Saved" badge, no modal.
- **A change that couldn't be sent** ([#678](https://github.com/Hagrid862/Thrustq/issues/678); **no Figma frame**, built from this text): when the server keeps refusing one queued change ([sync protocol](../architecture/sync-protocol.md#a-refused-change)), the indicator's place shows "Sync stopped. A change couldn’t be sent." with a small secondary button "Review change", which may wrap below the text. It opens a `dialog` "A change couldn’t be sent": "The server won’t accept this change, so nothing after it has been sent. Copy any text you want to keep, then discard the change to start syncing again." Then the change as a heading (what, on which issue: "New comment on WEB-12 “Title”"), each text the person typed in a read-only `textarea` with a small "Copy" button, the changes that are discarded with it ("Discarding it also discards 1 change that needs it:"), how many others wait ("2 other changes are waiting. They are sent after that."), and "Close" (focused first) and the danger button "Discard change" or "Discard N changes". Discarding asks again in a `dialog` with the verb: "Discard this change?", what will never be sent, "You can’t undo this.", and for a comment posted on this device "The comment’s text stays in its comment box." (the box takes it back). A dialog that is open when the change is discarded in another tab closes with the toast "This change is no longer waiting to be sent.". Online-only actions say the same line; the fields and the create issue form say "Sync stopped. Review the change that couldn’t be sent.", the form with its own "Review change", since it is a modal over the indicator. A passing failure (offline, 5xx, rate limit, expired sign-in) never shows any of this.
- **Offline states** (specimen row): actions that need a connection (the right column of the ADR 0002 offline table: the mutations marked `online: true`) all read one guard, `useConnectionGuard` in `lib/sync/connection-guard.ts`, which says "offline" for the offline line **and** for the error state, exactly as the indicator does, and gives the one text "Needs a connection", or, once sync has stopped until a reload, "Sync stopped. Reload the page." (while the server refuses a change, "Sync stopped. A change couldn’t be sent."). A source test fails when a screen decides on its own. They are disabled with the reason in a tooltip ("Needs a connection"); a new issue keeps the temporary ID `WEB-?` until it syncs. Searching, applying existing labels, editing, creating issues and comments keep working (ADR 0002).
- Keyboard and ARIA: [accessibility.md](accessibility.md#empty-error-and-sync-states).

### Issue list (#19)

Page "Prototype: Issue list" (`16:10846`).

The screens and flow ("Issue list") built from the components above. Owner decisions from the review of #19:

**Groups**
- Order: **active work first**: In Progress, In Review, Todo, Backlog, Done, Canceled. Pickers, filters, menus and the board keep the workflow order (Backlog → Canceled, [glossary](../product/glossary.md#statuses)).
- Done and Canceled are **collapsed by default** and can be expanded; the others start expanded. Remembering this per account is built ([#41](https://github.com/Hagrid862/Thrustq/issues/41), #449): one setting for every list, saved with each toggle, and a list with nothing remembered in the session starts from it ([group collapse state](../architecture/group-collapse-state.md)).
- Empty groups are hidden in a filtered list.

**`list/group-header`**
- Counts live on the group headers; the view header has **no** total ("12 / 40" was removed).
- A list whose groups with issues are all closed by default (only Done and Canceled have any) opens them while nothing is remembered, so it does not look empty.
- A header has 1 px of clear space above and below inside its 32 px, so the bands of closed groups stay apart.
- Every header has a chevron after the count: `icon/chevron-down` when expanded, `icon/chevron-right` when collapsed. Motion: one chevron rotates 90° in 120 ms, `cubic-bezier(.16, 1, .3, 1)`; with reduced motion it swaps without rotating, and rows appear or disappear without sliding.
- `State=default`: `surface/group-header`. `State=hover`: `surface/chip-hover` (`surface/hover` is almost the same as the band). A click anywhere on the header except "+" toggles the group.

**`list/issue-row`**
- **One anatomy** for every list of issues: a team's, a project's, My issues, a saved view, a cycle's, the triage queue, search results, Archive and Trash. From 768 px: a 32 px left gutter, priority, ID, status, title, then what the list adds (labels, project, assignee, dates, a note). The group headers above start their content at the same 32 px.
- **Phone** (below 768 px): always two lines in 56 px. Priority, status and title; then, under the title, the ID and what else fits. What doesn't fit is left out whole, never cut to a few letters: the first label in full and "+n". Created and Updated are not shown.
- **Marking** (bulk edit): with a mouse, a checkbox shows in the gutter on the row under the pointer or with the focus, and on every row while one is marked. A marked row has its box checked and the `surface/marked` fill. A touch screen has no boxes.
- **Editable-cell hover** (`Cell hover`): only the cell under the pointer gets a raised fill (`surface/chip-hover` + `shadow/control`, radius 6), 28 px high on every cell, and a tooltip with the action and shortcut ("Set status `S`"). The labels cell has 4 px padding for it.
- **"Blocked" mark** (P15, #429): `icon/blocked`, 14 px, `text/secondary`, after the title, when the issue has an open blocker (not Done or Canceled) the person can see. Accessible name "Blocked by an open issue"; the row's own name adds ", blocked", which the keyboard selection reads.
- **"New" marker** (`New`): a 6 px `accent/text` dot inside the row, in the gutter before the priority (the checkbox takes its place while it shows); on a phone in the gutter beside the title's line, as the Inbox's unread dot. Accessible name "New assignment".
- **Rolled-back change:** the row simply shows the old value again. The rollback toast alone explains it; no highlight on the row.

**My issues**
- Rows turn **`Project` on** (a quiet text column, 112 px, 72 below 1280, `type/small`, `text/tertiary`) and **`Assignee` off**: the assignee is always you.
- **Header action "Mark all as seen":** a `button` with `Type=text` (28 px, like every header control) with `icon/checks`, left of Filter; on a phone its icon alone, in the header. Shown **only while there are unseen assignments**; the command stays in `⌘K`. It clears the dots and the sidebar count, then disappears (screens 14 → 14b; default, hover, pressed and focus are drawn in Dark and Light next to screen 14).

**Filters:** the `filter/bar` sits inside the list card, above the first group (not as a band between the two cards).

### Display options (#694)

**No Figma frame exists.** It is built from the popover, the native select, `Toggle` and chip-like toggle buttons, and the build is what to accept or redraw.

- **Where:** a "Display" button (`icon/display`, `adjustments-horizontal`) after Filter in the header of a project, a team, My issues, a cycle and a saved view; icon only below 768 px, and below 1280 px on a project's and a cycle's header ([layout](layout.md#breakpoints-web)). While the options differ from what the page starts with it has a `surface/selected` fill, an `accent/text` icon and a 6 px accent dot. The List | Board switch is on all of these, My issues and a team's page included; below 480 px it is not in the header but "Layout", first in this panel.
- **Panel** (320 px popover with `space/16` padding, a bottom sheet on a phone, "Display options"): Grouping ("Columns" on a board), Ordering, Direction, "Show completed", "Show empty groups" ("Show empty columns"), the properties as pressed or unpressed chips (pressed: `surface/chip`, `text/primary` and a 12 px `icon/check`; unpressed: no fill, a `border/strong` edge, `text/secondary`, so it still looks like a toggle), and "Reset to default" while changed. A change applies at once. A built-in page remembers it in this browser; a saved view shows it as a change, and "Update view" stores it.
- **Groups:** the header has the group's mark (status or priority icon, avatar, label dot, project or cycle icon), its name and count, and "+", which starts a new issue with that value. Statuses and priorities keep their order; people (yourself first), projects and labels go by name, cycles current first, "No …" last. Grouped by label, an issue is under each of its labels. "No grouping" has no headers. Closed groups other than statuses are remembered for the session only.
- **Board:** the columns are the groups. Dragging (and `Space`) changes the status, priority, assignee or cycle the columns stand for; columns of projects and labels don't drag (a move renumbers the issue, and a card under two labels has none to trade). Each header has "Hide column" (`icon/hide`, `eye-off`); hidden ones are listed at the right end under "Hidden columns", each with "Show".
- **Rows and cards:** the properties are priority, ID, status, assignee, labels, project, cycle, due date, estimate (the toggle only when a team uses estimates), sub-issues, comments, created and updated. Untouched, they are what the page showed before there were options, plus the due date and the estimate on a row ([#702](https://github.com/Hagrid862/Thrustq/issues/702)). A key (`S`, `P`, `A`, `L`) opens its picker whether or not the property shows.
- **Estimate** ([#702](https://github.com/Hagrid862/Thrustq/issues/702), no Figma frame; [estimates](../product/estimates.md)): a row or card shows it only when the issue has one and its team uses estimates, as `icon/triangle` and the value ("3", or "M" on a T-shirt scale). On a row it is a button left of the due date that opens the picker: "No estimate" and the values of the scale. What a typed query starts with comes first, so "s" picks the size S.
- **Due date** ([#702](https://github.com/Hagrid862/Thrustq/issues/702), no Figma frame): a row or card shows it only when the issue has one. Once it has passed while the issue is open it is in `danger/text` with `icon/calendar-overdue`, and the row button's name ends in ", overdue". On a row it is a button left of the fixed columns that opens the due date picker: "No due date", Today, Tomorrow, End of this week (Friday), In one week, In one month, and any date typed ("fri", "dec 31", "in 2 weeks", `2027-03-04`).

### Bulk bar

Floats over the foot of the list while something is marked: a checked-box mark and "n selected" (`type/body-medium`), then Archive (secondary) and Delete (`danger-text`, no fill) between two dividers, then "Clear selection" with its key. It wraps on a narrow window, and the list keeps 80 px of room under its last row.

### Context menu of rows and cards (#694)

**No Figma frame of its own:** it is the `menu` of section 09 (`Kind=issue`) with more rows.

- **Opens** on right-click, long press (500 ms, a finger that stays within 10 px), `Shift+F10` or the `ContextMenu` key on the rows of a list and the cards of a board, and selects that row. Beside the rows, the browser's own menu stays. On a board on a touch screen a long press first picks the card up (after 250 ms), so the menu opens when the finger lifts where it was; a finger that moves on drags the card. The menu closes when its row, or the last mark it acts on, leaves the page.
- **Rows:** Open, Open in new tab · Set status, Set priority, Assign to, Assign to me, Add labels, Add to cycle, Remove from cycle, Move to project · Subscribe or Unsubscribe · Copy issue ID, Copy link, Copy as Markdown, Copy prompt. They are the command menu's commands for the issue, so what is listed, disabled ("Move to project" offline) or missing (an archived project) is the same in both. Parent and relation commands stay in the command menu and on the issue page.
- **Submenus:** the issue's status, priority, assignee and cycle are the checked `menuitemradio` of their list; each label it has is a checked `menuitemcheckbox`, and picking it takes it off. A long list scrolls.
- **Disabled rows** say why in a tooltip and in a line under their section, which a finger can read.
- **Marked rows:** on one of them the menu acts on all marked issues ("Actions for 3 issues"), without Open, the cycle items, subscribe and copy, like the command menu.
- Focus goes back to the row or card.

### Lists and tables

One look for every list that is not the issue list (no Figma frames):

- **Heading band:** 32 px, `surface/group-header`, `radius/8`, `type/small-medium`, `text/tertiary`, naming the columns (projects, initiatives, teams, cycles, labels, members, pending invitations, API tokens, templates, documents, archive). The rows under it share its columns. A phone has no band, or only the group's name: its rows stack. A column that no row fills is left out (a label's description, a cycle's capacity or points, a template's schedule or project); an empty value is a muted "No lead", "No date", "–". A cell does not repeat its heading's word (a label's "Issues" cell is the number); a phone, with no headings, says it ("12 issues").
- **Row heights:** 36 px for a one-line row, 44 px for a table row with controls (projects, teams, templates), 56 px for a two-line phone row.
- **`progress` bar:** 6 px, full radius, `surface/chip` track, `status/done` fill, with the numbers in words beside it (projects, initiatives, cycles).
- **Health** is a chip (`surface/chip`), everywhere it is shown.
- **Filtering** is the `filter/toggle` with a menu or panel, and chips over the list with "Clear filters". The projects page has a submenu each for Status, Health, Team and Lead, "Show archived", and on a phone "Sort by".
- **Row actions:** Archive and Trash show Unarchive or Restore on the row under the pointer, with the focus or marked (always on a touch screen, without a box). With a mouse an Archive or Trash row's checkbox shows as on an issue list (the row pointed at or focused, and every row once one is marked) and its action is a small secondary button; a phone has the action in the row's "…" menu, so the title keeps its room. Join of a team is a secondary button and Leave a text button. A banner's button ("One team so far", "Only Triage projects so far", "Invite" while you are alone) is secondary: the header has the page's primary one. Destructive ones ("Delete for good", "Empty trash", "Sign out") are in a "⋯" menu. A text button in a list is at least 36 px tall on a phone.
- **Triage rows:** the issue row above under a "Triage" header with its count, ending in the creator and the date. With a mouse, Accept (primary), Duplicate, Decline and Snooze (secondary), all small, show on hover and focus in their own place before the creator and the date, so they never cover the row's data; the place takes no room until then, and the title gives it up. A touch screen has them in a "⋯" menu on each row, a bottom sheet. A narrow window with a mouse keeps them on a third line.
- **Cycle page:** above the list, a summary bar with no surface of its own (a line of facts like the filter bar, 40 px): the stage ("Current", "Upcoming", "Past"), the dates, the progress and the points on every width, with "Details" at the end. A phone says the progress without its bar. Status groups without issues are left out. In "Cycle details" the burn-up chart names its day on a line of its own ("On Dec 6"), has a mark and a gridline at the top, the middle and zero, and draws the day's rule only where it isn't the chart's edge.
- **Timeline:** bars are 12 px pills at 60 % opacity, full under the pointer. Milestones have lines of their own under the bar: a diamond in the project's color with the name beside it, left of it where the right has no room or the today line is in the way, under it where neither side will do, and on a further line where the place is taken, so no name lies on a bar, another milestone or the today line. A milestone without a date is named in the project's column. An unscheduled project has "Set dates", a small secondary button that leads to its overview; with nothing to draw it is one line. In a card (an initiative's page) the names start where the rows of the cards over it do. A phone names every month; while there are six or fewer, the first and each January carry a short year ("Jan ’27").
- **Insights:** the tabs are "Chart" and "Dashboard". Totals are plain figures over the chart ("Issues 126"; several stand side by side, label over value), never tiles. The chart's title, actions and chart are one block at most 960 px wide, columns are 48 px at most, a phone has the choices in two even columns, the chart's actions stay at the right of its title (a long title wraps), what was left out of an empty chart is said right under its empty state, and the chart's Export and "Add to dashboard" show only when the chart has issues. Canceled, Duplicate and Triage have colours of their own.
- **Sessions:** a `surface/raised` card, a rule between rows, a device icon, "This device" as a chip.

### Inbox (#436)

**No Figma frame exists for the Inbox.** It is built from the issue list row above, and the build is what to accept or redraw.

- **Sidebar:** "Inbox" (`icon/bell`) above My issues, with the `badge/count` of unread notifications ("Inbox, 3 unread" for a screen reader). In the phone drawer like the other items.
- **Date groups:** rows are under "Today", "Yesterday", "Last 7 days", "Last 30 days" and "Older", each an `h2` with the look of a group header (32 px, no chevron) and the group's count after it.
- **Row (`inbox/row`):** the `list/issue-row` frame and gutter: the face of who did it (18 px, or a glyph for a reminder) where a row has its priority, the issue ID (72 px), the title (the row's link: medium `text/primary` while unread, `text/secondary` after), who did what in one `text/tertiary` column on the right (240 px, 160 below 1024: "Ada commented") and the time. No rules between rows.
- **Row actions:** with a mouse, Mark as read or unread, Snooze and Delete show at the end of the row under the pointer. The keys and the long-press menu do the same.
- **Below 768 px (#589):** two lines in the 56 px row: face and title; then, under the title, the ID, who did what and the time.
- **Unread:** the 6 px `accent/text` dot inside the row, in the gutter (on a phone beside the face), and the title in medium weight. Its accessible name is part of the row's: "Ada commented, WEB-42: Fix the login, unread, Dec 10, 2026, 9:00 AM".
- **An issue opened from a notification** has "← Inbox" as its first crumb, which goes back to the list where it was. On a phone it replaces the team's crumb.
- **Header:** the title "Inbox"; only while something is unread, the text button "Mark all as read" with `icon/checks`, its icon alone on a phone (as "Mark all as seen" in My issues); and "Filter", the `filter/toggle` of the other toolbars (icon only on phones; selected fill and a count while a filter is set). It opens a menu, so it has no pressed state. The set filters are chips over the list, with "Clear filters" at the right end, as in `filter/bar`. No view switch.
- **Empty:** "You're all caught up." (`empty/state`, no action).
- **Keys:** `J` `K` and the arrows move, `Enter` opens the issue and marks it read, `U` toggles read and unread.

### Subscribe and the Notifications page (#442)

**No Figma frame exists for either.** They are built from the issue view's header row and from the settings pages (the `Toggle` and the page layout of API tokens), and the build is what to accept or redraw.

- **Subscribe (issue view header, `⌘K`):** a secondary small button in the row above the title, left of "Copy prompt": "Subscribe" with `icon/subscribe` (`bell`) while you are not subscribed, "Unsubscribe" with `icon/unsubscribe` (`bell-off`) while you are. The label is the action and changes with the state, so the button has no pressed state of its own; it is the same element, so focus stays on it. The state is the same rule the server uses for who is told ([data model](../architecture/data-model.md#issue_subscription)): your manual choice if there is one, else you created the issue, it is assigned to you, or you wrote a comment that still exists. `⌘K` has "Subscribe" / "Unsubscribe" with the issue ID, found only from the start of the word. Both are offline-capable (the change queues). Unsubscribing does not stop `assigned` and `mentioned`: they are aimed at you.
- **Workspace menu, as built:** "This workspace" (Members, Teams, Labels, Templates, Settings), then the submenus "Your account" (Profile, Notifications, Sessions, API tokens) and "Theme" and "Keyboard shortcuts", then Leave workspace and Sign out. "Notifications" has `icon/notification-settings` (`bell-cog`).
- **Theme** (`icon/theme`, [theme](README.md#theme-web)) is a submenu with System, Light and Dark, the current one checked.
- **Page `/{workspace}/settings/notifications`:** the header title "Notifications", then one card "What reaches you" that starts with a short text (`text/secondary`): what "In-app" and "Email" mean and that both off means you are not told, and a line in `text/tertiary` that the choices are yours and for this workspace only. Then one row per type in the order of P7 (assigned to you, mentions, new comments, status changes): the name (`text-body-medium`, `text/primary`) and a line of what it is (`text-small`, `text/tertiary`) on the left, two `Toggle`s on the right under the column names "In-app" and "Email", on every width (the switches' own labels are for assistive technology), no rule between rows. Each row is a group named by its type, so "In-app" and "Email" are told apart.
- **Behaviour:** a switch applies at once (`notification_preference.set`, only that switch is sent) and works offline. While sync is stopped the switches stay focusable (`aria-disabled`) and a line says why.

### Profile page (#585)

**No Figma frame exists.** It is the field-and-Save form of the workspace settings.

- **Workspace menu:** "Profile" (`icon/profile`, `user-edit`, [icons](icons.md)), first in the group of your own pages, above "Notifications", for every member.
- **Page `/{workspace}/settings/profile`:** the header title "Profile", then one field "Display name" with the hint "People see it instead of your email address, …. It is the same in every workspace." and Save. Saving needs a connection, like the other renames; offline Save says so. A name is 1 to 80 characters on one line; the toast reads "Name saved".

### Webhooks page (#446)

**No Figma frame exists.** It is built from the API tokens page (#404) and the settings pages: the header title, then one card "Webhooks" with a short text in `text/secondary` and the list; the build is what to accept or redraw. API tokens and Sessions keep their text inside their card the same way.

- **Where it is:** "Webhooks" (`icon/webhook`, `webhook`, [icons](icons.md)) for owners only, in the settings pages' own list ([settings pages](layout.md#settings-pages)), after "Members". A member who opens `/{workspace}/settings/webhooks` gets Not found, as for any page that does not exist.
- **Header:** "Create webhook" (primary), which also shows in the empty state, centred like the other empty states, next to a link to the guide.
- **A webhook** is one item of the card's list, under a `border/default` line: its address as a `text-body-medium` `h3` (cut with an ellipsis, the full address on hover), a `text-small` `text/secondary` line "Whole workspace · Issue created, Comment edited" (or "Team Web · …"), a line "On · Made by you" (Off in `danger/text`, "Made by Ben", "Made by someone who left") and, when the server turned it off, its reason in `danger/text`. Then a row of small buttons: **Send test event**, **Deliveries** (a disclosure with a chevron: `aria-expanded`, opens the log under the item), **Turn on** (when off), and a "More for …" menu with Edit, Turn off, Rotate secret, Take over (only for a webhook someone else made) and Delete (danger). Every button's accessible name ends with the address, so two items are never ambiguous.
- **Create and edit** are a 400 px dialog like "Create token": URL, Events (a checkbox each, with a line of what it is, grouped, each group with "Select all" / "Clear all"), and Send ("Whole workspace" or "One team" in a segmented control, then the team in a native select). The title and the Cancel / Create webhook footer stay in place while the rest scrolls. Nothing is chosen at first: the dialog asks for at least one event. A refused address is shown under the field with the server's words.
- **The secret** is shown once, after Create and after Rotate, exactly as the token is: read-only field, `Copy` (then `Copied`), only `Done` closes it (`Esc` and the scrim do nothing), and it is in no list, no storage and no address. Rotate asks first and says that the old secret stops signing at once.
- **The log** ("Deliveries") is a table of the last 50 attempts: Event (with "Attempt 3" or "Redelivery" under it), Result (`Delivered (200)`, `Failed: status 500`, `Waiting`, `Not sent: …`; failures in `danger/text`), Duration ("120 ms", "1.4 s"), Time, and a text button **Redeliver** on every entry that has been sent and is not a test event. It reads itself again every 3 seconds while an entry made in the last two minutes is waiting, and has a Refresh button. Below 768 px an attempt takes two lines (the event and Redeliver; result, duration and time) and the column names are for screen readers only.
- **Delete, Take over** ask first, in the confirmation dialog; Delete is the red one. So does **Turn on** for a webhook whose maker is no longer an owner (#527): it says that you become its maker, and to check the address and rotate the secret.
- **Offline:** like API tokens, nothing is queued. A request that cannot be made says "Needs a connection" and changes nothing.

### Cycle pages (#427)

**No Figma frame exists for the cycle pages.** They are built from the project page (header, List | Board switch, filter bar, list and board) and the issue list's group header, and the build is what to accept or redraw.

Below 768 px (#589) the header's breadcrumb drops "Cycles" (the sidebar has it), below 400 px the team too; a long cycle name takes two lines, in `type/small` below 360 px. With the team's cycles turned off the sidebar has no "Cycles", so the link stays at every width, with the name under it when both don't fit on a line.

- **Sidebar:** under a team that has cycles on, "Current cycle" (`icon/refresh`) and "Cycles" (`icon/calendar-event`), indented one step like the projects, between the team row and its projects. "Current cycle" is the running cycle's page and is left out on a day no cycle runs; "Cycles" stays selected on the page of any cycle that is not the running one.
- **Team page header:** a "Cycles" link (`icon/calendar-event`) before "Documents", while the team has cycles on or has cycles from when it had. Below 1024 px both are their icons alone; a phone keeps only Cycles.
- **Cycle page header (`h1`):** "Team / Cycles / Cycle 5", the team and "Cycles" as links in `text/tertiary`, then the dates ("Dec 14 – Dec 27", `text-small`, `text/tertiary`; they, "Current" and the progress are hidden below `xl`, for screen readers only), "Current" in `accent/text` while the cycle runs and the progress "3/7" (`text-small`, `tabular-nums`) as on a project. A screen reader gets the sentence: "Cycle 5, Dec 14 – Dec 27, Current, 3 of 7 issues done". Right after it the List | Board switch, on the right Filter and Create issue, as a project's.
- **Content:** the generic issue list or the board of a project, over the whole team: each row or card reads its own project's prefix for its ID. The filter bar and panel offer Status, Priority, Label, Assignee and Project. No "Save view": a saved view has no cycle scope.
- **Empty:** "No issues in this cycle yet." with Create issue (`empty/state`).
- **Cycles page (`/{workspace}/team/{teamId}/cycles`):** the header title "Team / Cycles", the team's velocity on a bar over the list ("Velocity 1 issue per cycle from the last 3 cycles"), then up to three sections in the content card: Current, Upcoming (soonest first) and Past (newest first), each with a heading band (32 px, `surface/group-header`, name, count and the column names Dates, Progress, Capacity, Points; Past has no Capacity, and Capacity and Points show only when some cycle fills them; the name keeps to 240 px, so the dates stand beside it, and the progress takes the room left, its bar at most 400 px) over rows: the name (and "Cycle 5" after a name), the dates, a `progress` bar with "3 of 7 done" (or "No issues"), the share of capacity and the points (a dash where there is none). The running cycle is a card (`surface/raised`, `shadow/control`, `radius/12`). A phone row is two lines: name and dates, then progress, capacity and points. The row is one link to the cycle's page; its name is its text ("Cycle 5, Dec 14 – Dec 27, 3 of 7 issues done"). Empty: "This team has no cycles. An owner can turn them on in team settings."

### Issue view prototype (#20, approved)

Page "Prototype: Issue view" (`18:21338`), flow "Issue view" (starts on a copy of the issue list, `19:27312`; Figma can't link across pages). Built only from existing components and tokens: default Dark `18:21339` and Light `18:22312`, editing, the four pickers, comments, issue menu, move to project, rollback, loading, empty, Not found, below 1024 px.

Rules the prototype adds (approved on 2026-12-07, [prototypes](prototypes.md)):
- The header card holds only the breadcrumb; the ID, Copy prompt and "⋯" stay above the title. The breadcrumb looks as a project's: parents in `text/tertiary`, `text/secondary` on hover, an inset focus ring, the text on the title's left edge (the document page's too, whose current page is `text/primary`).
- Pickers open under their property row. The **Project** row opens the "Move to project" step of the command menu (without the current project), then a confirm dialog. The due date picker is the app's [date picker](#dates-properties-and-page-sections).
- **Title:** `Enter` or leaving the field saves; `Esc` restores the previous title; an empty title is not saved.
- With no sub-issues, only a small text `button` "Add sub-issue" shows under the description.
- Loading reuses `skeleton/row` in both columns. Below 1024 px the properties are a list under the title and the sidebar is behind a button.
- Not in the MVP: previous / next issue, a marker on comments queued offline.

### Create issue (#22)

`create-issue` set (`23:35509`, section "14 create-issue" on the Components page). 640 px overlay on the scrim, opening at the same top position as the command menu (**open**).

- Before anyone is known (a page load on a device with no local copy, until the session is confirmed), Create issue and `C` open nothing and say so in a toast: "Not ready yet. Still checking your session.", or, without a connection, "Not ready yet. Waiting for the connection." ([#680](https://github.com/Hagrid862/Thrustq/issues/680)). Once the session has answered that the workspace of the address is not the person's, they say "This workspace doesn’t exist, or you don’t have access to it." instead. A toast of this kind that is still on screen is not raised again ([#689](https://github.com/Hagrid862/Thrustq/issues/689)).
- `State=collapsed` (quick create, F7): title field ("Issue title"), project chip, secondary button "Add details" `⇧Enter` at the left of the footer (**open**), primary "Create issue" `Enter`. As built, both states start with a small "Create issue" title and a close button, the title field is `type/section`, the description has no box of its own, and the project chip shows the project's icon and color. In both states the footer's buttons ("Add details", attach, "Create issue") are the default 28 px; the property buttons are small. Closing the dialog returns focus to what opened it.
- `State=expanded` (full form, F6): title, description, then project, status, priority (`P`), assignee (`A`), labels (`L`) as small secondary buttons that open the pickers; "Create issue" creates with `⌘Enter`. The title wraps, the project chip names a project as the picker's rows do ("Triage (Web)" when several teams have one, in both states), a chip that still reads like the status says "Project" first, the chips stand in two even columns on a phone, and Create more, attach and "Create issue" have a footer row of their own.
- Added in [#702](https://github.com/Hagrid862/Thrustq/issues/702) (no Figma frame), in the expanded form: "Estimate" (while the team uses estimates), "Due date" (the due date picker), "Parent" (a search of the project's top-level issues), "Relation" (first the kind, then the issue; each one is a chip that takes it off again) and the switch "Create more". A relation is sent after the issue (`issue_relation.add`); "Duplicate of" creates the issue as Canceled (P15). With "Create more" on, the form stays open: title, description and relations are cleared, the rest stays.
- The component shows the empty form, so "Create issue" is disabled until the title has text. `Tab` from the title goes to the project chip.
- After creating: the overlay closes, the issue appears in matching lists, and a toast shows the new ID with "Open".
- `Esc`: closes an empty form; with content it asks "Discard this issue?" (destructive dialog) (**open**).

### Mobile navigation (#23)

Section "15 mobile" (`23:44027`) on the Components page.

- `mobile/tab-bar` (`23:44096`, iPhone, D-N1): My issues, Projects, Search, Settings; `Selected` variant. A **floating solid capsule**: 64 px, `radius/full`, `surface/overlay`, `border/strong`, `shadow/overlay` (light mode: the light overlay shadow), 16 px from the sides and 24 px above the bottom edge. No blur, translucency or glass effect. Four 52 px targets (at least 44) with 24 px icons and a label. Selected: a capsule with `surface/selected`, the 1 px `accent/focus` outline, `accent/text` icon and label; the others `text/secondary` icon and `text/tertiary` label.
- `mobile/header` (`23:44097`): 48 px, 44 px leading and trailing targets (menu or back; create), and an optional `Filter` property that adds `filter/toggle` before create. Leading is hidden on iPhone tab roots. Phone web also has a search button before them, which opens the command menu as a sheet (#447); the Figma component does not draw it yet.
- Phone rows reuse `list/issue-row` at 56 px, in two lines (see [Issue list](#issue-list-19)).
- Phone web uses a drawer (85 %, max 320) behind the menu button, not a tab bar.
- **Mobile modals and sheets** (quick create, pickers, the drawer) are floating cards: 8 px from the screen edges (and from the keyboard), `radius/12` on all four corners, on the scrim. Never edge to edge.
- **Full-bleed** group headers and rows have no corner radius on phones; fields are inset from the edges.

### Filters and saved views (#24)

- `filter/bar` has a `Save view` property (off by default). On, it shows a small text button left of "Clear filters"; on a changed saved view its label is "Update view".
- **Filters panel** (the filter UI; dropdown filter menus are retired): a 240 px card to the right of the main column (`surface/panel`, `shadow/card`, `radius/12`, 8 px gap), outside the page content. Header "Filters" with "Clear filters" (only while filters are set), then one `filter/section` per field: Status, Priority, Label, Assignee, Creator, Project, Cycle, Due date, Created, Updated (#433; a page lists the ones that make sense for it). Options are `picker/item` rows with checkmarks, in workflow order.
- The toolbar **`filter/toggle`** opens and closes it, as do `⌘K` → "Filter", a chip and "+ Filter". Picking a value applies it at once and adds or updates its chip; the panel stays open until closed. It works the same in list and board, and filters stay when switching.
- Chips read "Status: Todo, In Progress". The panel does not replace them: they stay visible when it is closed and each can be removed there.
- On first open Status and Label are expanded; collapsed sections are remembered per browser (per account: #41).
- `picker` stays for editing an issue's properties, not for filtering.
- As built (#199): the section badge shows only while the section is collapsed and above zero. The Project section appears only where more than one project is in scope (a team's list with several visible projects, My issues; never a project's own list). Assignee lists "No assignee" first, then the people who can see the scope's projects. A selected value the local copy doesn't know is listed as "Unknown" so it can be unchecked. Opening the panel moves focus to the Status header; `Esc` closes it and returns focus to the toggle. Below 1024 px it is a modal dialog, so its close and `Esc` behave like any overlay. The panel's open state is not remembered; collapsed sections are (`localStorage`, `thrustq:filter-sections`).
- As built (#422, filters v2, roadmap P4). No Figma frame exists for these controls and the Figwright plugin did not answer, so they are built from the existing `segmented/control` and `filter/chip`; draw them or accept the build ([needs-nikodem](../needs-nikodem.md#422-the-new-filter-controls-have-no-figma-frame)).
  - Under the header, a **Match all | Match any** `segmented/control` ("Match", a radio group): `any` keeps an issue that meets one condition, `all` (the default) wants every one. It is set before the second condition exists and stays; with fewer than two conditions it changes nothing. "Clear filters" puts it back to all. A line separates it from the sections.
  - Each open section starts with an **is | is not** `segmented/control` ("Label: is or is not"). "is not" keeps the issues that have none of the checked values. With no value checked the switch is kept in the panel and applies to the next one; with a value checked it rewrites the condition at once and keeps the values.
  - **No label** is the first row of Label and **No assignee** the first of Assignee (the Assignee row was "Unassigned"; the filters now use the issue's own words). No label stands alone: checking it unchecks the labels and the other way round, and it is announced ("No label selected, labels cleared"). Under "is not" it means "has a label".
  - Chips read the operator: "Status: Todo" for is, "Label is not Bug" for is not, "Label: No label", "Assignee is not No assignee". One chip per field; a field a link gave several conditions shares one ("Status: Todo; is not Done").
  - **+n chip:** the chips take one line. When the bar is too narrow the last ones leave the line, the tab order and the accessibility tree, and a "+n" chip ("+2 more filters") says how many; it opens the panel, which lists everything. The bar measures itself (`ResizeObserver`), so opening the panel can make a chip move to "+n". Without a panel to open nothing is hidden and the chips scroll.
  - Address: `?status=todo,done&f=label:nin:<id>&f=label:empty&match=any`, see the filter model; the new controls add no new parameter shape.
- As built (#433, the due date, created, updated, creator and cycle fields). No Figma frame; the sections are the same `filter/section`, so there is nothing new to draw but the order.
  - **Creator** lists the same people as Assignee, without a "no" row (an issue always has a creator). **Due date**: No due date, Overdue, Due this week. **Created** and **Updated**: Last 24 hours, Last 7 days, Last 30 days; they take one window, so checking another moves the check, and "is not" means older than it. **Cycle**: No cycle, Current, Upcoming, then the cycles of the page's team, newest first (My issues spans teams, so it has the first three only). No due date and No cycle stand alone like No label, with the same announcement.
  - The new sections start collapsed; a person's remembered choice for the five old ones is kept (`thrustq:filter-sections` now holds `{"collapsed":[…]}`; the plain list it held before still reads).
  - Pages: a project's list has no Project filter; My issues no Assignee; a **cycle's page has no Cycle filter** (one cycle's issues) and keeps the rest. Chips: "Due date: Overdue", "Created is not Last 7 days", "Cycle: Current", "Cycle: No cycle", "Creator: Ana". Address: the new fields are `f` parameters only (`?f=due_date:in:overdue&f=cycle:in:current`).
  - "Overdue" and "Due this week" read the date in the browser's time zone; the windows are instants; a cycle's days are UTC.
- Narrow screens (**open**, [layout](layout.md#filters-panel)): an overlay with the scrim; values still apply at once and "Show N issues" closes it.
- Every toolbar uses `filter/toggle`; there is no plain Filter button.
- Saved views (Should, personal) list under "Saved views" in the sidebar with `icon/filter`.
- As built (#129): "Save view" (a small text button in the bar) opens a popover, 280 wide, with one `field` (Name) and Cancel / Save view. A saved view's header shows only its name, with the usual toolbar and a "⋯" menu: Save as new view, "Share with team" or "Stop sharing" for the creator of a team or project view (#444), then (behind a divider, danger) Delete view, which opens the destructive `dialog`. While the view's filters or layout differ from what is stored the bar shows "Update view" in the place of "Save view". Built without the Figma file (the plugin did not answer); check it against `23:51186` to `23:52493` when it can.

### Onboarding, members and settings (#29)

- `member/row` (`23:62147`, section "16 member row" `23:64622` on the Components page): 44 px, `avatar`, name (`type/body`) and email or expiry (`type/small`, `text/tertiary`) in columns under "Name", "Email" and "Role" (on a phone the email goes under the name and the role under the email, so neither is cut by the role control), a small secondary `button` for the role ("Owner", "Member", with `icon/chevron-down`; its menu checks the current role, and picking that one changes nothing; "Resend" on a pending invitation) and "⋯" (a danger text "Revoke" on a pending invitation).
- Sign-in and invitation screens (auth redesign, approved): split layout. Form side on the left (`brand/lockup` top left, the 360 px column centred with one `type/small` `text/tertiary` footer line under it), `auth/brand-panel` on the right (720 px). Phones stack `auth/brand-hero` above the form; inputs and buttons are 44 px there. From there up, every full-width button of the column is 32 px, like the fields. Titles use `type/issue-title`.
- **Sign-in words come from the app, not from Figma** (Nikodem, 2026-12-22, #373). The `[SIGNIN]` frames draw other words (among them a "Send sign-in link ↵" button); do not copy them into the build, and do not report the difference again. Layout, type and colour still follow Figma. The form and the footer of the first screen read: title "Sign in to Thrustq"; description "Enter your email address. We'll send you a link and a code to sign in or sign up."; button "Continue" ("Sending…" while the request runs); footer "No password needed. The link and code work for N minutes." (N is `SIGN_IN_EXPIRES_IN_MINUTES`).

#### Auth components (new, section "Auth components" `23:64751` on the #29 page)

Kept on the #29 page so the redesign did not touch the Components page; move them to a numbered section there at handoff (#28).

- `brand/mark` (`23:64752`): 24 px, `radius/6`, `accent/button` fill, three "thrust" lines in `accent/on-button`. Placeholder logo until a real one exists (approved).
- `brand/lockup` (`23:64756`): `brand/mark` + "Thrustq" in `type/section` `text/primary`, gap 8. Used top left on every desktop auth screen and inside `auth/brand-hero`.
- `auth/brand-panel` (`25:67876`), variants `Preview=product | email | invitation`; text properties `Headline`, `Body`, `Changelog`. Shell C card look (`surface/panel`, `shadow/card`, `radius/12`, padding 48). Background built only from tokens: a faint 48 px grid of `border/default` lines (decorative), with no glow. Top: a "New" strip (`surface/raised` pill, `accent/text` on `surface/selected` chip). Middle: the preview, built from real components: `product` = three `board/card` instances (default, selected, dragging), each **124 px** high: the priority row, the title, the `details` row (due date, sub-issues, comments) and a label (#423; the build had 100 px without the details row), and a `kbd` hint; `email` = the sign-in email (`brand/mark`, primary `button`, the sign-in code); `invitation` = the workspace card (the workspace's `avatar`, the colour the sidebar gives it, and its name; no members, which the public lookup doesn't give). A link that doesn't work, or an invitation that can't be used, keeps the same split layout and panel as one that works: the form column holds the glyph, the heading and one primary button, left aligned like the form. Bottom: headline (`type/issue-title`), body (`type/reading`) and three shortcut hints (`kbd` + `type/small`).
- `auth/brand-hero` (`25:69091`): the phone version, a slim card as tall as its content (padding 16) with `brand/lockup` and a `Headline` text property (`type/body`, `text/secondary`). No grid and no preview.
- Form dialogs (create team, create project, invite): the `dialog` look (400 px, `radius/12`, scrim) with `field`s; Cancel then the verb.
- Project access uses `segmented/control` (Public | Private).

The components added for #22 to #29 (`create-issue`, `mobile/tab-bar`, `mobile/header`, `member/row`, `brand/mark`, `brand/lockup`, `auth/brand-panel`, `auth/brand-hero`) show only the states the prototypes use. Hover, pressed and focus states and Light specimen cards are still to be drawn before handoff (#28).

### Filter section and toggle (#24)

`filter/section` (`25:69776`, section "17 filter section" `25:69719` on the Components page): the collapsible category header of the filters panel. Same pattern as `list/group-header`: name, count, chevron (down open, right collapsed).

| Property | Values |
| --- | --- |
| `Collapsed` | false, true |
| `State` | default, hover (`surface/hover`), focus (2 px `accent/focus` inset ring) |
| `Name`, `Badge` | text; boolean (the `badge/count` of active filters in the section, hidden at zero, visible when collapsed) |

32 px, `radius/8`, `type/body-medium`. A button with `aria-expanded`: `Enter` or `Space` toggles. A `border/default` line ends each section. Option rows are 32 px (44 on a phone). Each option row starts with its checkbox, drawn also while unticked, then the value's icon and name.

`filter/toggle` (`32:71250`, section "18 filter toggle" `32:71213`): the toolbar button, 28 px, `icon/filter` + "Filter".

| Property | Values |
| --- | --- |
| `Active` | false (the secondary button look, `shadow/control`); true while filters are set (`surface/selected` + `accent/text` icon, no outline; without a badge, a 6 px `accent/focus` dot in the top right corner, as on a changed Display button). An open panel without filters only fills it with `surface/selected` |
| `State` | default, hover, focus (2 px ring outside) |
| `Badge` | boolean: how many filters are set (one per chip in the filter bar), shown only when above zero |

`aria-pressed` follows the panel being open.

### Shell C uses the new components

The Shell C header (dark and light) uses an icon-only `segmented/control` for List | Board, with the other actions on the right, `button` secondary for Filter and `button` icon-only for More. The sidebar's Create issue button is `button` with `Type=icon-primary`.

### Known limits

- `list/issue-row`: `Selected` and `Hover` are booleans (overlay layers), not a variant set, so both can be turned on at once by mistake. Don't.
- `list/issue-row`: `Assignee` only shows or hides the avatar. The assignee's `Initials` and `Color` are set on the nested `avatar` instance, not row props. Rows built before the `Color` variant carry a fill override bound to the same `avatar/*` token instead.
- `list/group-header`: no `focus` or `pressed` variant is drawn; keyboard focus uses the standard inset 2 px `accent/focus` ring.
- The annotated Shell C clone in Design system section 06 still uses the old selected-row override. It looks identical to `Selected=true`.
- **Old buttons still in the file:** `button/secondary` (`1:178`) and `button/icon` (`1:182`) in frame `1:89`. `list/group-header` still uses `button/icon` for its add button; swap it for `button` `icon-only` before deleting either.
- **Nested segment states aren't exposed:** hover, pressed, focus and labels inside a `segmented/control` are set on the nested `segmented/segment` instances, not on the control.
- **Swapping an icon drops its color override.** Changing the `Icon` property on an instance resets the icon's color, so a primary or `icon-primary` button turns grey on teal and a selected icon-only segment loses `text/primary`. Swap the nested icon instance directly instead (the Create issue buttons are set up this way), or re-apply the color token.
- **`picker/item` leading slot is 16 × 16.** A swapped nested instance keeps the slot's size: avatars show at 16 px (18 elsewhere) and 14 px status icons sit 1 px up-left of center. The avatar's initials don't scale with it, so the nested initials text is set to `type/avatar-sm` (9 / 12, about 56 % of the circle) in every picker specimen, dark and light; a new avatar placed in the slot needs the same override.
- **Per-variant text is an override.** Figma text properties share one default across all variants of a set, so the search `input` has a fixed placeholder and always shows its icon (`Leading icon` and `Placeholder` only affect `Type=text`), and `picker` has no `Query` property. The keycap key is the nested `kbd`'s own `Key` property ("I"), not a property of `picker/item`.
- **The light picker shadow is an override.** Effect styles don't follow variable modes: the component carries `shadow/overlay`, and Light instances override it with `shadow/overlay-light`.
- **No footer in the labels picker.** "Create label" appears only in the `create` and `offline` states, as the single item.
- **Tight contrast on pressed items:** dark `status/canceled` 3.10 and light `label/green` 3.00 on `surface/overlay-pressed`. Brief state.
- **Menu rows are `picker/item` instances.** The command menu's 36 px rows are an override of the height binding (`size/command-item` instead of `size/menu-item`). Hover, pressed and disabled rows are the `picker/item` states; the menu specimens show only default, active and one disabled row.
- **`command menu` text is an override.** Query, placeholder and the footer's "Back" are edited on the instance layers, not properties; the step chip's text is `command/step-chip`'s `Label`. `command menu` is built from fixed specimens: add rows by creating `picker/item` instances in the `list` frame.
- **The set preview shows text defaults.** A Figma text property has one default for all variants, so the `picker/item` set reads "Todo" in every row, also in the `Tone=danger` rows. Instances always set `Label`.
- **Danger rows have their own icon property.** Figma keeps the red icon across a swap only when the icon layers match, so `Danger icon` is meant for the 16 px Tabler components built from #35 on (`user-minus`, `logout`, `copy`, …). An older icon (layer name `path`) may come in grey: check after swapping. The same applies to a leading icon on a `danger-text` button.
- **Keycaps inside an item** are set on the nested `kbd` (its `Key` property); in the `active` and `disabled` item variants the nested keycap has a different layer id than in `default`.
- **Feedback text is an override.** Toast text and icon, dialog title, body and buttons are edited on the instance, not properties. The destructive dialog's confirm button is a `button` instance with `Type=danger`, so its states keep the danger fill.
- **Not drawn in #36:** the toast stack and its bottom-right position (specified in text), toast hover and pause, the animated shimmer (specified in text), a toast with the `icon/info-circle` or an offline toast (the icons exist for later).
- **Board focus ring has no 2 px gap.** The card `focus` state is a 2 px outside stroke instead of the separate `focus-ring` layer, so the card's own edge is replaced while focused. Cards have no pressed state; dragging has no tilt.
- **Board overrides:** priority, ID, title, avatar, label chips and the column header (status icon, name, count) are overrides on the instance. The label chip dot color is a fill override bound to `label/*`. The details row icons stay `text/secondary` (the text is `text/tertiary`).
- **Not drawn in #37:** the page-level board (several columns inside the content card, with the horizontal scroll), a keyboard "picked up" announcement, a drag preview of several cards, empty column add action, WIP limits (not in scope), an overdue due date style.
- **Issue view text is override.** Title, description, comment author, time and body, composer text and avatar initials are edited on the instance. The Labels row in `issue/properties` is built from chips, not an `issue/property` instance, so it has no state variants; Created by is a plain read-only row.
- **Issue view below 1024 px (#188):** one column: header row, title, the properties as a list, then the description. The sidebar is behind the shell's button. On a phone (< 768) property rows are 44 px and a picker is as wide as the screen minus 8 px each side. Not built: the scrim behind a phone picker, which the mobile prototype draws as a status sheet. Every change to a property is announced politely ("Status changed to Done"), made by you or by a pull.
- **Issue view gaps:** the layout below 1024 px and the page loading skeleton are drawn in the #20 prototype. Not drawn: "Mark all as seen", the due date picker, the full date on hover and comment Markdown rendering (described). The comment-editing focus ring was hand-sized and needs adjusting if the comment width changes.
- **Pressed property row:** uses `surface/selected` (the keyboard-selection tone).
- **Empty and error text is an override.** The sentence, title and action of `empty/state` and `error/page` are edited on the instance (the Kinds only preset the common ones). `synced` in `sync/indicator` is an empty 28 px frame in Figma (a component can't be truly empty); in the product the indicator renders nothing when synced.
- **Not drawn in #39:** the other sign-in and invitation screens (`[SIGNIN]` code field, `[INVITE-ACCEPT]` wrong account and blocked states) and the spinning sync icon (specified in text).
- **Not built:** the label color choice when creating a label (the MVP defines none), (the multi-line description editor was built in #38).
- **The button keycap is plain text** (`type/small`), not the boxed `kbd`, to keep 28 px.
- **The filter chip's default edge is decorative** (the ring of `shadow/control`); the text carries the meaning.
- **Light chip hover** is a subtle step (fill 1.15); stronger would push `text/tertiary` on the chip below 4.5.
- **Light specimens** on the Components page are hand-placed instances; if variants move inside a set, update the Light grids.

## States per component

Every interactive component needs these states, in both modes, before it's done. ✓ = required, ● = built.

| Component | Default | Hover | Pressed | Focus | Disabled | Other |
| --- | --- | --- | --- | --- | --- | --- |
| `button` (primary, secondary, text, icon-only, icon-primary, danger, danger-text) | ● | ● | ● | ● | ● | Small size ●; loading not used for core actions |
| `filter/chip` (filter, add, overflow) | ● | ● | ● | ● | — | Removable (×) ● |
| `segmented/segment` / `segmented/control` | ● | ● | ● | ● (inset) | — | Selected ●, selected + pressed ● |
| `sidebar/item` | ● | ✓ | ✓ | ✓ (inset) | — | Selected ●, with badge ●, with keycap ● |
| `list/issue-row` | ● | ● | — | ✓ (inset ring) | — | Selected ●, selected + hover |
| `input` (text, search) | ● | ● | — | ● | ● | Error ●, filled ● |
| `picker/item` (menus and command menu reuse it in #35) | ● | ● | ● | ● (= active item) | ● | Checked ●, with shortcut ● |
| `menu` (workspace, issue, member) rows | ● | ● | ● | ● (= active row) | ● | Submenu ●, `Tone=danger` ● |
| `command menu` | ● | ● | ● | ● (= active row) | — | Filtered ●, filtered-copy ●, nested step ●, no results ●, on scrim ● |
| `command/step-chip` | ● | ● | ● | ● | — | — |
| `toast` / `dialog` / `tooltip` / `skeleton/row` | ● | via `button` | via `button` | via `button` | — | Message, action, rollback; confirm, destructive (filled red), on scrim; with and without shortcut; three widths |
| `issue/title`, `issue/description`, `issue/comment`, `issue/composer` | ● | ● | — | ● | — | Empty ●, editing ●, filled ●, edited ● |
| `issue/property` | ● | ● | ● | ● (inset) | — | Created by is read-only (no states) |
| `issue/sub-issue` | ● | ● | — | ● (inset) | — | — |
| `empty/state`, `error/page` | ● | via `button` | via `button` | via `button` | — | Four empty kinds, four error kinds |
| `sync/indicator` | ● | — | — | — | — | Offline ●, syncing ●, synced (renders nothing) ● |
| `board/card` | ● | ● | — | ● | — | Selected ●, dragging ●, ghost (drag source) ●, details on/off ● |
| `board/column` | ● | — | — | — | — | Drop target ●, empty ● |

## To build

Sub-issues of #16. Notes come from the Design system page, section 08.

| Sub-issue | Group | Status |
| --- | --- | --- |
| [#33](https://github.com/Hagrid862/Thrustq/issues/33) | Buttons, filter chip and filter bar, segmented control | **Done** (above) |
| [#34](https://github.com/Hagrid862/Thrustq/issues/34) | Inputs and pickers | **Done** (above) |
| [#35](https://github.com/Hagrid862/Thrustq/issues/35) | Menus and command menu | **Done** (above) |
| [#36](https://github.com/Hagrid862/Thrustq/issues/36) | Feedback | **Done** (above; owner review applied 2026-12-07) |
| [#37](https://github.com/Hagrid862/Thrustq/issues/37) | Board | **Done** (above; owner review applied 2026-12-07) |
| [#38](https://github.com/Hagrid862/Thrustq/issues/38) | Issue view blocks | **Done** (above; owner review applied 2026-12-07) |
| [#39](https://github.com/Hagrid862/Thrustq/issues/39) | Empty and error states | **Done** (above; owner review applied 2026-12-07) |
| [#40](https://github.com/Hagrid862/Thrustq/issues/40) | Icon wrapper (web), code only | **Done** (`apps/web/components/icon.tsx`), specified in [icons.md](icons.md) (one `Icon` component, `stroke = 1.5 × 24 / size`) |

