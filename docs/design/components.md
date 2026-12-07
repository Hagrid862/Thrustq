# Components

> Issue: [#16 Build component library in Figma](https://github.com/Hagrid862/Thrustq/issues/16) (sub-issues #33–#40) · Figma: [Thrustq](https://www.figma.com/design/bCBodUacDyUvydVExG1ekZ/Thrustq), page "Components" (`2:1604`), frame "Components" (`1:89`) on page "Shell prototype", and section 08 on page "Design system"
>
> **Figma is the visual source; this doc is the written spec.** Names and props match the Figma components exactly. Tokens: [tokens.md](tokens.md). Icons: [icons.md](icons.md). Accessibility: [accessibility.md](accessibility.md).

## Existing (done)

### Foundations (frame `1:89`, page "Shell prototype")

| Component | Props (Figma) | Notes |
| --- | --- | --- |
| `icon/status/*` (6): backlog, todo, in-progress, in-review, done, canceled | — | 14 px, shape + `status/*` color |
| `icon/priority/*` (5): urgent, high, medium, low, none | — | 16 px, bars or the urgent square |
| `icon/*` (17) | — | Tabler outline paths, 16 px, 1.5 px stroke. 16 in frame `1:89`, plus `icon/x` (`3:1794`, page "Components", the remove target in filter chips). Mapping in [icons.md](icons.md) |
| `avatar` | `Initials` (text) | 18 px, `avatar/text` on `avatar/*`, initials `type/micro` (11). Shown at 16 px in `picker/item`, where the initials use `type/avatar-sm` (9) |
| `chip/label` | `Label` (text) | Dot + name, `border/strong` edge, `type/small-medium` |
| `chip/more` | `Count` (text, "+1") | Overflow chip after 2 labels |
| `kbd` | `Key` (text) | Keycap: `type/micro`, `border/strong`, `radius/4` |
| `badge/count` | `Count` (text) | The "new" marker count |
| `sidebar/item` (component set, `2:1574`) | Variant `Selected` (`false` / `true`); `Label` (text), `Icon` (instance swap), `Badge` (bool), `Key` (bool) | 28 px. `Selected=true`: `surface/selected`, `text/primary` label, `accent/text` icon |
| `list/group-header` | `Name` (text), `Count` (text), `Status` (instance swap) | 32 px, `surface/group-header`, radius 6, status icon + name + count + add |
| `list/issue-row` | `Priority`, `Status` (instance swap); `ID`, `Title`, `Date` (text); `Label 1`, `Label 2`, `More labels` (bool); `Selected`, `Hover`, `Assignee` (bool; `Assignee` defaults to true) | 36 px, radius 6, clipped. ID and date widths bound to `size/col-id` and `size/col-date`. Selected = `surface/selected` + 2 px `accent/focus` bar |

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
- Heights bound to `size/button` (28) and `size/button-sm` (24); icon-only width bound too; radius `radius/6`.
- `Type=primary`: `accent/button` with `accent/on-button`; hover `accent/button-hover`, pressed `accent/button-pressed`.
- `Type=icon-primary`: the same fills and states as primary, icon only (`accent/on-button` icon), 28 / 24 px square, all five states. Used for the sidebar Create issue button.
- Secondary, text, icon-only: hover `surface/hover`, pressed `border/default`. Secondary has a `border/strong` edge.
- Focus: a 2 px `accent/focus` ring layer, 2 px outside. Disabled: label, shortcut and icon in `text/disabled`.
- `Type=danger` (bordered like secondary) and `Type=danger-text` (like text): destructive actions, all five states in both sizes. Label and icon are bound to `danger/text` inside the variant; hover `surface/overlay-hover`, pressed `surface/overlay-pressed` (the secondary and text fills would drop light `danger/text` below 4.5). Used by the destructive `dialog` (`danger`) and the comment Delete (`danger-text`).
- Shortcut hint (`Shortcut` on): plain `type/small` text after the label, `text/tertiary` (`text/secondary` when pressed).

**`filter/chip` and `filter/bar`**
- `Kind=filter`: reads "Status: Todo" (glossary): `Field` + `Operator` (":") + `Value`, then a × remove target (`icon/x`) with its own 24 × 24 hit area. `Kind=add`: the dashed "+ Filter" chip. `Kind=overflow`: the "+n" chip.
- Hover: `surface/chip-hover` fill + `border/strong` edge. Default: `surface/raised` with a decorative `border/default` edge.
- `filter/bar`: the 36 px row (`size/filter-bar`) under the header. `filled`: chips, "+n", "+ Filter", a spacer, then "Clear filters" as a small text `button`. `empty`: only "+ Filter". Padding and gap bound to space tokens.

**`segmented/segment` and `segmented/control`**
- Selected segment: `surface/segment-selected` fill, `text/primary` label. Selected + pressed uses `surface/selected`. Unselected: no fill, `text/tertiary` label; hover `surface/hover`.
- The segment's focus ring sits **inside** the segment (inset), because the control clips its children.
- In Shell C the view switcher is `Segments=2, Active=first, Style=icon-label` (List | Board). `Segments=3` exists for later use; its third segment is a neutral placeholder, not a product view.

**Usage rules**
- **At most one primary button per view.** Everything else is secondary, text or icon-only.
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
| `picker/item` | `4:3241` | 15 | `State` (default, hover, pressed, active, disabled) · `Checked` (false, true) · `Destructive` (false, true; true only with `Checked=false`) | `Leading` (instance swap, default `icon/status/todo`), `Label` (text), `Shortcut` (bool, off), `Submenu` (bool, off), `Destructive icon` (instance swap, default `icon/user-minus`) |
| `picker` | `4:3890` | 14 | `Kind` (status, priority, assignee, labels) · `State` (default, filtered, empty; labels also create, offline) | — (the query and placeholder are text overrides on the `query` layer) |

**`input` and `field`**
- 32 px (`size/input`), width 240 by default and resizable, `surface/raised`, 1 px `border/input` edge, `radius/6`, `space/8` padding and gap, `type/body`. Sits on `surface/panel` or `surface/overlay`, never inside a hovered or selected row.
- Hover strengthens the edge to `text/tertiary`; the fill doesn't change (`surface/hover` under `border/input` would drop below 3:1). Focus is the 2 px `focus-ring`, 2 px outside, edge unchanged. Error: edge `danger/text`, always with the message in `field`. In light mode `danger/text` is `#C2331F` since #35 (was `#D03A28`), so the error edge and message are slightly darker than first built; one token for errors and destructive actions (owner decision). Disabled: `border/default`, `text/disabled`.
- Search: `icon/search`, placeholder "Search issues…", optional `/` keycap (`Shortcut`) while empty and unfocused. Text: placeholder "Issue title".
- `field` = label (`type/small-medium`, `text/secondary`) above, hint (`text/tertiary`) or error (`danger/text`) below. The error says what to do, e.g. "Use 2–5 letters".

**`picker/item`**
- The row of every list on `surface/overlay`: 32 px (`size/menu-item`), `radius/4` (concentric: popover 8 − padding 4), `space/8` padding and gap. Leading slot (status or priority icon, `avatar`, `dot/label`, `icon/user`), label, then the `kbd` keycap (`Shortcut`) and/or the `icon/check` (`Checked`).
- hover: `surface/overlay-hover`. Pressed: `surface/overlay-pressed`, keycap `text/secondary`. Active (the keyboard-highlighted item, = focus): `surface/overlay-hover` plus a 2 px `accent/focus` bar on the left, the same mark as the selected issue row. Disabled: `text/disabled`. Checked is the check icon in `accent/text`, never a tint alone.
- `Destructive=true`: label and icon bound to `danger/text` (disabled: `text/disabled`), same fills and states as a normal row. The icon comes from `Destructive icon`; `Leading` has no effect on these variants.
- Reused by menus and the command menu in #35 (36 px items there).

**`picker`** (the popover)
- Level 3: `surface/overlay`, `border/strong`, `radius/8`, `shadow/overlay`, 240 wide, 4 px padding. A 32 px filter row (`icon/search` + query), a `border/default` divider, then the items.
- **status** (Backlog … Canceled, workflow order) and **priority** (Urgent … No priority last) show the current value checked. **assignee**: "Assign to me" with the `I` keycap, divider, "Unassigned", then people with avatars; lists only people who can see the project. **labels**: multi-select with check marks and `dot/label` dots.
- `filtered`: the query narrows the list and the first match is active. `empty`: one line "No results", no action. Labels only: `create` offers "Create label “…”" when nothing matches; `offline` shows it disabled with "Needs a connection" below (creating a label needs a connection, ADR 0002; applying existing labels works offline).
- Opens next to its cell or button (status `S`, priority `P`, assignee `A`, labels `L`). Status, priority and assignee close on pick; labels stay open. Keyboard and ARIA: [accessibility.md](accessibility.md#pickers).

### Menus and command menu (#35, page "Components" `2:1604`)

Section 09 `menu` (frame `7:4519`): Dark card with the real sets, Light card with an instance of every variant, usage notes.

| Component set | Node | Variants | Variant properties | Other properties |
| --- | --- | --- | --- | --- |
| `menu` | `7:4778` | 3 | `Kind` (workspace, issue, member) | — (rows are `picker/item` instances) |
| `command menu` | `7:5003` | 4 | `State` (default, filtered, step, empty) | — (query text and step chip are overrides) |
| `command/group` | `7:4871` | 1 | — | `Label` (text) |
| `picker/item` (extended) | `4:3241` | 15 | new `Destructive` (false, true) | new `Submenu` (bool, off): trailing `icon/chevron-right`; new `Destructive icon` (instance swap) |

**`menu`** (dropdown and context menu)
- Level 3: `surface/overlay`, 1 px `border/strong`, `radius/8`, `shadow/overlay`, 240 wide, `space/4` padding. Every row is a `picker/item` (32 px, `size/menu-item`) with its hover, pressed, active and disabled states from #34; dividers are the same `border/default` line as in pickers.
- `workspace`: Invite people, Create team, Create project, divider, Sign out. `issue` (right-click or `Shift+F10` on a row): Set status `S`, Set priority `P`, Assign to… `A`, Assign to me `I` (disabled in the specimen: already yours), Add labels `L`, divider, Copy issue ID, Move to project with the `Submenu` chevron. `member` (people lists): Change role (submenu), divider, Remove Ana.
- **Destructive items:** "Remove Ana" and "Sign out" are `picker/item` with `Destructive=true` (label and icon in `danger/text`, no overrides), last behind a divider and never first. "Remove Ana" opens a confirm dialog that repeats the verb (#36). Glossary: "Remove" takes someone out of a scope.
- The first row in each specimen is the keyboard-active item (`J` / `K` or `↑` / `↓`: `surface/overlay-hover` + 2 px `accent/focus` bar). Focus returns to the trigger on `Esc`.
- Submenu: `→` or `Enter` opens it, `←` closes it. Keycaps show the action's own shortcut.

**`command menu`** (`⌘K`)
- 640 wide, level 3 with `radius/12`. Input row 48 px (`size/command-input`): `icon/search`, the query (`type/reading`; placeholder "Type a command or search…" in `text/tertiary`) and an `Esc` keycap. Items are `picker/item` instances set to 36 px (`size/command-item`); the list has `space/8` padding, so the `radius/4` items are concentric with the 12 px card. Groups use `command/group` (28 px, `type/small-medium`, `text/tertiary`). The footer shows the keys: `↑↓` Navigate, `Enter` Select, `Esc` Close.
- `default`: Commands (Create issue `C`, Switch to board, Invite people) and Issues (ID + title, status icon). Items are verb-first commands (glossary). `filtered`: the query "move" leaves Move to project, active, with the submenu chevron. `empty`: one plain line "No results", no action.
- `step` (nested): picking Move to project replaces the list with the projects (Triage, Web app, API) and adds a step chip to the input (`surface/overlay-hover`, `radius/4`, `type/small-medium`); the placeholder becomes "Find a project…" and the footer says `Esc` Back. `Esc` or `Backspace` on an empty query goes back one step; at the first level `Esc` closes. The confirmation that follows names both IDs (glossary, "Move").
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
- Level 3: `surface/overlay`, `border/strong`, `radius/8`, `shadow/overlay`. 360 wide, min 40 high, `space/8` and `space/12` padding, `icon/check` or `icon/alert-triangle` (16) + `type/body` text.
- `message`: confirmation ("Invitation link copied"). `action`: confirmation plus one small text `button` ("WEB-43 created", "Open"). `rollback`: an optimistic change that was refused; it names the issue and the reason ("Couldn’t save WEB-42: you no longer have access."), with the alert icon bound to `danger/text` inside the `rollback` variant. No exclamation mark, no blame (glossary).
- Shown 4 s (6 s with an action), paused on hover and focus, newest on top, at most 3. `role="status"`; only a rollback that needs action uses `role="alert"`.

**`dialog`**
- Level 3 with `radius/12`, 400 wide, `space/24` padding. Title (`type/section`) is a question naming the object ("Make Web public?", "Remove Ana?"), body (`type/reading`, `text/secondary`), buttons right-aligned: Cancel (secondary) then the confirm button.
- `confirm`: primary button "Make public". `destructive`: the confirm button repeats the verb and the name ("Remove Ana", `button` with `Type=danger`) and the body states the impact with numbers ("Ana will lose access to 3 private projects. 12 issues will be unassigned."). Never "OK", "Yes" or "Submit" (glossary).
- Focus is trapped and returned to the trigger. `Esc` cancels.

**`tooltip`**
- Level 3 (`surface/overlay`, `border/strong`, `radius/6`), `type/small` label and the boxed `kbd` when `Shortcut` is on: "Create issue `C`". The same words as the button and the command menu. After 400 ms on hover or at once on keyboard focus; `Esc` hides it. Every icon-only button has one.

**`skeleton/row`**
- 36 px (`size/row`) in a level-1 card (`space/6` padding, `radius/12`): a status disc, ID bar, title bar (140, 220 or 320), date bar in `surface/hover`, the hover tone. Shown only while a first load has no cached data (never a spinner, never for cached data).
- Motion: a soft highlight sweeps across the bars (1.4 s, linear). With `prefers-reduced-motion` there is no shimmer: the bars are static. The list is `aria-busy="true"`, the bars are `aria-hidden`.
- Keyboard and ARIA: [accessibility.md](accessibility.md#feedback).

### Board card and column (#37, page "Components" `2:1604`)

Section 11 `board` (frame `12:5632`): Dark card with the real sets, Light card with an instance of every variant, usage notes.

| Component set | Node | Variants | Variant properties | Other properties |
| --- | --- | --- | --- | --- |
| `board/card` | `12:5752` | 6 | `State` (default, hover, selected, focus, dragging, ghost) | — (priority, ID, title, avatar and label chips are overrides) |
| `board/column` | `12:5954` | 3 | `State` (default, drop-target, empty) | — (status icon, name and count are overrides) |

**`board/card`**
- Level 2: `surface/raised`, 1 px `border/default`, `radius/8`, 284 wide, `space/12` padding, `space/8` gap. Row 1: `icon/priority/*`, issue ID (`type/small`, `text/tertiary`), spacer, `avatar`. Then the title (`type/body`, `text/primary`) and up to 2 `chip/label` instances.
- `hover`: `surface/chip-hover` with a `border/strong` edge (`surface/hover` is only 1.01:1 on `surface/raised`). `selected` (keyboard selection, arrow keys): `surface/selected` plus the 2 px `accent/focus` bar, the same mark as the selected list row. `focus`: 2 px `accent/focus` ring outside. `dragging`: lifted to level 3 (`surface/overlay`, `border/strong`, `shadow/overlay`), no tilt. `ghost`: a dashed `border/strong` slot where the card left.

**`board/column`**
- 300 wide, a plain lane (no fill, no border) on the content card, `space/8` padding and gap. Header 32 px: status icon (14), status name (`type/body-medium`), count (`type/small`, `text/tertiary`), small icon-only add `button`.
- `drop-target`: the lane in `surface/selected` with a dashed 2 px `accent/focus` edge and a 2 px `accent/focus` insertion line between cards. `empty`: "No issues", no action.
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
| `issue/properties` (component) | `12:6454` | 1 | — | — (4 `issue/property` rows + a Labels row) |
| `issue/description` | `12:6501` | 3 | `State` (default, empty, editing) | — |
| `issue/comment` | `12:6578` | 3 | `State` (default, hover, editing) | `Edited` (bool) |
| `issue/composer` | `12:6612` | 3 | `State` (default, focus, filled) | — |
| `issue/activity` (component) | `12:6613` | 1 | — | `Text`, `Time` (text) |

- **Layout:** main column up to 760, properties column 280, 40 apart. The title, description, Activity and composer are in the main column; the issue ID (`type/small`, `text/tertiary`) sits above the title. The assembled page is in the Dark and the Light card.
- **`issue/title`:** `type/issue-title`, placeholder "Issue title". Hover `surface/hover`; focus the 2 px `accent/focus` ring.
- **`issue/property` / `issue/properties`:** 32 px rows (`size/menu-item`): Status, Priority, Assignee, Labels (chips wrap), Project. Each opens the picker from #34 (`S`, `P`, `A`, `L`). Hover `surface/hover`, pressed `surface/selected` (`border/default` would put light `text/tertiary` at 3.87), focus an inset 2 px ring. Empty values: "Unassigned", "No priority".
- **`issue/description`:** Markdown body (`type/reading`), placeholder "Add a description…". `editing` is the multi-line editor deferred from #34: `surface/raised`, `border/input`, `radius/6`, a separate 2 px `focus-ring` layer, min height 120, hint line. Changes save when the field loses focus.
- **`issue/comment`:** avatar, name, relative time, "edited" (`Edited`), Markdown body. Edit (`Type=text`) and Delete (`Type=danger-text`) are small buttons shown on hover and keyboard focus, only for the author. `editing` shows the field with "Save comment" and "Cancel". Delete asks to confirm with the verb (dialog, #36).
- **`issue/composer`:** "Add a comment…" and a primary "Comment" button, disabled while empty. `focus` has the ring, `filled` enables the button.
- **`issue/activity`:** avatar, past-tense text, relative time. The section label is "Activity" (never history). Entries are never edited; comments share the chronological stream.
- Keyboard and ARIA: [accessibility.md](accessibility.md#issue-view).

### Empty and error states (#39, page "Components" `2:1604`)

Section 13 `empty and error states` (frame `12:6982`): Dark card with the real sets, Light card with an instance of every variant, usage notes.

| Component set | Node | Variants | Variant properties | Other properties |
| --- | --- | --- | --- | --- |
| `empty/state` | `12:7021` | 4 | `Kind` (project, my-issues, no-results, no-team) | — (text and action are overrides) |
| `error/page` | `12:7046` | 3 | `Kind` (not-found, link-expired, invite-only) | — |
| `sync/indicator` | `12:7064` | 3 | `State` (offline, syncing, synced) | — |

**`empty/state`**
- One short sentence (`type/reading`, `text/secondary`) and at most one action, centered, 360 wide, `space/48` padding. No illustration. The action is a secondary `button` (the sidebar already carries the one primary action).
- `project`: "No issues yet." + Create issue `C`. `my-issues`: "Nothing assigned to you." `no-results`: "No issues match these filters." + Clear filters. `no-team`: "You're not in a team yet. Ask an owner to add you." (no dead-end form). Board columns keep their own one-line "No issues" (#37).

**`error/page`**
- The shared "Not found" page: title "Not found" (`type/section`), body "This page doesn't exist, or you don't have access to it.", action Go to My issues. The same page for a missing page and for no access, so private projects don't leak. Never "Access denied", "Forbidden" or "You don't have permission" (glossary).
- `link-expired` (sign-in): "This link has expired, send a new one." + Send a new link. `invite-only`: "Thrustq is invite-only for now. Ask someone to invite you." (no action). Calm and plain: no "Oops", no exclamation marks, no error codes.

**`sync/indicator`**
- Sidebar footer, 28 px (`size/sidebar-item`). Exactly two texts: "Offline, changes will sync" (`icon/cloud-off`) and "Syncing…" (`icon/sync`, spins only without reduced motion), `type/small`, `text/secondary`. `synced` renders nothing: no wording, no "Saved" badge, no modal.
- **Offline states** (specimen row): actions that need a connection are disabled with the reason in a tooltip ("Needs a connection"); a new issue keeps the temporary ID `WEB-?` until it syncs. Searching, applying existing labels, editing, creating issues and comments keep working (ADR 0002).
- Keyboard and ARIA: [accessibility.md](accessibility.md#empty-error-and-sync-states).

### Shell C uses the new components

The Shell C header (dark and light) uses `segmented/control` for List | Board, `button` secondary for Filter and `button` icon-only for More. The sidebar's Create issue button is `button` with `Type=icon-primary`.

### Known limits

- `list/issue-row`: `Selected` and `Hover` are booleans (overlay layers), not a variant set, so both can be turned on at once by mistake. Don't.
- `list/issue-row`: `Assignee` only shows or hides the avatar. The assignee's initials and color are overrides on the nested `avatar` instance, not row props.
- The annotated Shell C clone in Design system section 06 still uses the old selected-row override. It looks identical to `Selected=true`.
- **Old buttons still in the file:** `button/secondary` (`1:178`) and `button/icon` (`1:182`) in frame `1:89` have no instances left. Delete them in the next cleanup of `1:89`.
- **Nested segment states aren't exposed:** hover, pressed, focus and labels inside a `segmented/control` are set on the nested `segmented/segment` instances, not on the control.
- **Swapping an icon drops its color override.** Changing the `Icon` property on an instance resets the icon's color, so a primary or `icon-primary` button turns grey on teal and a selected icon-only segment loses `text/primary`. Swap the nested icon instance directly instead (the Create issue buttons are set up this way), or re-apply the color token.
- **`picker/item` leading slot is 16 × 16.** A swapped nested instance keeps the slot's size: avatars show at 16 px (18 elsewhere) and 14 px status icons sit 1 px up-left of center. The avatar's initials don't scale with it, so the nested initials text is set to `type/avatar-sm` (9 / 12, about 56 % of the circle) in every picker specimen, dark and light; a new avatar placed in the slot needs the same override.
- **Per-variant text is an override.** Figma text properties share one default across all variants of a set, so the search `input` has a fixed placeholder and always shows its icon (`Leading icon` and `Placeholder` only affect `Type=text`), and `picker` has no `Query` property. The keycap key is the nested `kbd`'s own `Key` property ("I"), not a property of `picker/item`.
- **The light picker shadow is an override.** Effect styles don't follow variable modes: the component carries `shadow/overlay`, and Light instances override it with `shadow/overlay-light`.
- **No footer in the labels picker.** "Create label" appears only in the `create` and `offline` states, as the single item.
- **Tight contrast on pressed items:** dark `status/canceled` 3.0017 and light `label/green` 3.0138 on `surface/overlay-pressed`. Brief state.
- **Menu rows are `picker/item` instances.** The command menu's 36 px rows are an override of the height binding (`size/command-item` instead of `size/menu-item`).
- **`command menu` text is an override.** Query, placeholder, step chip and the footer's "Back" are edited on the instance layers, not properties. `command menu` is built from fixed specimens: add rows by creating `picker/item` instances in the `list` frame.
- **Destructive rows have their own icon property.** Figma keeps the red icon across a swap only when the icon layers match, so `Destructive icon` is meant for the 16 px Tabler components built from #35 on (`user-minus`, `logout`, `copy`, …). An older icon (layer name `path`) may come in grey: check after swapping. The same applies to a leading icon on a `danger` button.
- **Keycaps inside an item** are set on the nested `kbd` (its `Key` property); in the `active` and `disabled` item variants the nested keycap has a different layer id than in `default`.
- **Feedback text is an override.** Toast text and icon, dialog title, body and buttons are edited on the instance, not properties. The destructive dialog's confirm button is a `button` instance with `Type=danger`, so its states keep the danger color.
- **Not drawn in #36:** the scrim behind a dialog (no token), the toast stack and its position, the animated shimmer (specified in text), a toast with the `icon/info-circle` (the icon exists for later).
- **Board cards keep a faint `border/default` edge in dark mode.** Elevation says level 2 has no edge in dark; one bound stroke can't switch per mode, so the specimens keep the edge in both.
- **Board focus ring has no 2 px gap.** The card `focus` state is a 2 px outside stroke instead of the separate `focus-ring` layer, so the card's own edge is replaced while focused.
- **Board overrides:** priority, ID, title, avatar, label chips and the column header (status icon, name, count) are overrides on the instance. The label chip dot color is a fill override bound to `label/*`.
- **Not drawn in #37:** the page-level board (several columns inside the content card, with the horizontal scroll), a keyboard "picked up" announcement, a drag preview of several cards, empty column add action, WIP limits (not in scope).
- **Issue view text is override.** Title, description, comment body, composer text and activity avatar/initials are edited on the instance. The Labels row in `issue/properties` is built from chips, not an `issue/property` instance, so it has no state variants.
- **Issue view gaps:** sub-issues and "Mark all as seen" are not drawn (Should, not Must); the full date on hover, comment Markdown rendering and the responsive layout below 1024 are described, not drawn.
- **Light pressed property row:** uses `surface/selected` (the keyboard-selection tone), because `border/default` failed contrast for light text/tertiary (3.87) and status icons (2.74).
- **Empty and error text is an override.** The sentence, title and action of `empty/state` and `error/page` are edited on the instance (the Kinds only preset the common ones). `synced` in `sync/indicator` is an empty 28 px frame in Figma (a component can't be truly empty); in the product the indicator renders nothing when synced.
- **Not drawn in #39:** the other sign-in and invitation screens (`[SIGNIN]` code field, `[INVITE-ACCEPT]` wrong account and blocked states), the app-level "something went wrong" error, and the spinning sync icon (specified in text).
- **Not built:** the label color choice when creating a label (the MVP defines none), (the multi-line description editor was built in #38).
- **The button keycap is plain text** (`type/small`), not the boxed `kbd`, to keep 28 px.
- **The filter chip's default border is decorative** (1.28 dark, 1.36 light); the text carries the meaning.
- **Light mode:** unselected segment hover (`surface/hover`) and selected-pressed (`surface/selected`) are only 1.08 and 1.07 away from the selected fill. Brief states, and the label color still changes.
- **Light chip hover** is a subtle step (fill 1.16, border 1.12); stronger would push `text/tertiary` on the chip below 4.5.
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
| `menu` (workspace, issue, member) rows | ● | ● | ● | ● (= active row) | ● | Submenu ●, destructive ● |
| `command menu` | ● | ● | ● | ● (= active row) | — | Filtered ●, nested step ●, no results ● |
| `toast` / `dialog` / `tooltip` / `skeleton/row` | ● | via `button` | via `button` | via `button` | — | Message, action, rollback; confirm, destructive; with and without shortcut; three widths |
| `issue/title`, `issue/description`, `issue/comment`, `issue/composer` | ● | ● | — | ● | — | Empty ●, editing ●, filled ●, edited ● |
| `issue/property` | ● | ● | ● | ● (inset) | — | — |
| `empty/state`, `error/page` | ● | via `button` | via `button` | via `button` | — | Four empty kinds, three error kinds |
| `sync/indicator` | ● | — | — | — | — | Offline ●, syncing ●, synced (renders nothing) ● |
| `board/card` | ● | ● | — | ● | — | Selected ●, dragging ●, ghost (drag source) ● |
| `board/column` | ● | — | — | — | — | Drop target ●, empty ● |

## To build

Sub-issues of #16. Notes come from the Design system page, section 08.

| Sub-issue | Group | Status |
| --- | --- | --- |
| [#33](https://github.com/Hagrid862/Thrustq/issues/33) | Buttons, filter chip and filter bar, segmented control | **Done** (above) |
| [#34](https://github.com/Hagrid862/Thrustq/issues/34) | Inputs and pickers | **Done** (above) |
| [#35](https://github.com/Hagrid862/Thrustq/issues/35) | Menus and command menu | **Done** (above) |
| [#36](https://github.com/Hagrid862/Thrustq/issues/36) | Feedback | **Built, ready for approval** (above) |
| [#37](https://github.com/Hagrid862/Thrustq/issues/37) | Board | **Built, ready for approval** (above) |
| [#38](https://github.com/Hagrid862/Thrustq/issues/38) | Issue view blocks | **Built, ready for approval** (above) |
| [#39](https://github.com/Hagrid862/Thrustq/issues/39) | Empty and error states | **Built, ready for approval** (above) |
| [#40](https://github.com/Hagrid862/Thrustq/issues/40) | Icon wrapper (web), code only | **Blocked, no Figma work.** Needs the project setup (#32); specified in [icons.md](icons.md) (one `Icon` component, `stroke = 1.5 × 24 / size`) |

