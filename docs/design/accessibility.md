# Accessibility

> Issue: [#18 Accessibility guidelines](https://github.com/Hagrid862/Thrustq/issues/18) · Figma: [Thrustq](https://www.figma.com/design/bCBodUacDyUvydVExG1ekZ/Thrustq), page "Design system", section 09
>
> **Figma is the visual source; this doc is the written spec.** Target: **WCAG 2.2 AA** on the web, plus the platform equivalents natively. Builds on [tokens](tokens.md), [platform differences](../product/platform-differences.md#accessibility) and the [glossary](../product/glossary.md).

## Contrast

| What | Minimum |
| --- | --- |
| Text (`text/primary`, `secondary`, `tertiary`, `accent/text`) on every surface it sits on | **4.5:1** (3:1 only at 18 px+, or 14 px+ semi-bold) |
| Non-text: status and priority icons, label dots, focus ring, input borders | **3:1** |
| `text/disabled` | Exempt (inactive UI only) |

**Verified pairs** (by script, recomputed 2026-12-25 for the new surface values, both modes; full numbers in [tokens.md](tokens.md#colors)). The ratios in the dated notes below are recomputed too.
- Every text token ≥ 4.5 on all seven surfaces. Tightest: dark `text/tertiary` 4.84, light `text/tertiary` 4.53, light `accent/text` 4.76.
- Every status, priority, label and focus pair ≥ 3.0 on panel, selected and bg. Tightest (light, on selected): `label/green` 3.08, `status/in-progress` 3.20, `accent/focus` 3.26.
- `border/input` ≥ 3.0 on panel, raised and bg.

**Rule:** `border/input` is **never used on `surface/selected` or `surface/hover`** (2.84 and 2.98 in light mode). Inputs don't sit inside selected or hovered rows.

Borders and shadow rings on cards, chips and buttons are below 3:1 and aren't failures: the text carries the meaning, not the edge. In forced-colors mode shadows are dropped and the transparent 1 px border of a card or control draws the edge. Forced colors also drops fills and shadows, so the current sidebar row, tab and segment get a 1 px outline there (the 2 px focus ring takes its place on focus), and a switch gets a border and a system-colored knob (`Highlight` when on).

**Filters panel (#24):** a labelled `complementary` region, "Filters". The toggle has `aria-pressed` and its badge is part of its name ("Filter, 3 active"). Section headers are buttons with `aria-expanded` (`Enter` / `Space`); options are checkboxes (`Space`). `Tab` moves through headers and open options; `Esc` closes the panel and returns focus to the toggle. Contrast checked by script in both modes: no failures.

**Filters v2 (#422):** "Match all / any" (a radio group named "Match", before the first header, reached with `Shift+Tab` from the header that has focus on opening) and each open section's "is / is not" (a radio group named "Status: is or is not", the first stop of the section) are native radios in a `segmented/control`: `Tab` enters on the chosen segment, the arrow keys move and choose. Checking "No label" unchecks the labels (and the reverse), which a polite live region says. Chips read as one sentence ("Label is not Bug"); the "+n" chip is a button named "+2 more filters", and the chips it stands for are inert and `aria-hidden`, so a screen reader and `Tab` meet each filter once, in the chips or in the panel. Axe runs on the panel with the new controls and on the bar with "+n" (`apps/e2e/tests/accessibility.spec.ts`).

**Buttons, filter chips, segmented control (#33):** 164 state pairs checked by script in both modes. One failure, fixed: the light pressed shortcut hint on secondary and text buttons was `text/tertiary` on `border/default` (3.87); it now uses `text/secondary` (on today's pressed fill, `surface/overlay-pressed`, 5.90 / 5.45). Lowest text pair after the fix: the filter chip operator when pressed, 4.84 dark / 4.53 light. Lowest ring pair: light focus ring on the page background, 3.48. The secondary button, chip and segmented-control edges are decorative shadow rings or fills (the text explains the boundary). Disabled is exempt.

**Inputs and pickers (#34):** contrast checked by script in both modes. Input edge `border/input` 3.24 / 3.31 on raised, 3.03 / 3.31 on overlay (lowest light: 3.03 on the page background); hover edge `text/tertiary` 5.44 / 5.27; error edge and text `danger/text` ≥ 5.36 dark and 5.55 light on raised, panel and overlay (light value `#C2331F` since #35; edge on the page background 6.68 / 5.08); placeholder `text/tertiary` 5.44 / 5.27. Picker item label on overlay, hover and pressed ≥ 11.87; the check (`accent/text`) ≥ 4.64 on pressed; the active outline `accent/focus` on the hover fill 7.22 / 3.36. Status, priority and label icons on the hover fill ≥ 3.17 and on the pressed fill ≥ 3.00 (tightest: dark `status/canceled` 3.10, light `label/green` 3.00). One failure, fixed: reusing `surface/segment-selected` for the light pressed item put `label/green` at 2.93; the new `surface/overlay-pressed` fixes it. Disabled is exempt. The picker edge (the ring of `shadow/overlay`) and divider are decorative.

## Focus

- Every interactive element shows a focus ring on **`:focus-visible`** (keyboard focus), not on mouse clicks.
- Ring: **2 px `accent/focus`**. Offset **2 px** outside on controls (buttons, chips), **−1 px** on fields (on their own edge), **−2 px** (inset) on rows, sidebar items and segments so the parent's edge doesn't clip it.
- In Figma the ring is a separate `focus-ring` layer: a 2 px `accent/focus` stroke, 2 px outside the button; inside the segment for segments, because the segmented control clips its children. On the web it's `outline` + `outline-offset`, not a box-shadow spread.
- Never remove the outline without replacing it. Never rely on a color change alone.
- Focus order follows the visual order: sidebar, header, content. Dialogs and the command menu trap focus and return it to where it came from on close.
- **Focus never ends on `body`** (WCAG 2.4.3). When what had focus goes away: a removed row (member, invitation, token, webhook) hands it to the next row, else to the list's heading or the page's content; an issue that left its group or column hands it to the selected issue; a button that took itself away ("Clear selection", "Update view") or a closed filters overlay hands it to what stays beside it. Only focus that was still there moves: a person who has gone elsewhere, blank space included, is not pulled back by a later change.

## Single-key shortcuts

WCAG 2.1.4 (Character Key Shortcuts): the workspace menu has **Keyboard shortcuts** with the switch **Single-key shortcuts**, on by default and kept per browser. Off, no key without `⌘` or `Ctrl` that types a character acts (letters, `/`, `Shift+J`, also `J` `K` in menus and `P` `A` `L` on the chips of Create issue); the arrows, `Enter`, `Esc`, `Space` (also the peek of a list) and `⌘` / `Ctrl` shortcuts still do, and keycaps, hints and `aria-keyshortcuts` of the keys that are off are left out. Only the narrow touch screen (phone web, [layout.md](layout.md)) does without bulk edit and the `A` and `L` cells, never a narrow window with a keyboard.

**Sequences (#699).** `G` then a letter goes to a page and `O` then a letter opens a list to pick from. The second key has 1.5 s; `Esc` or a click ends the wait, and a letter that names nothing does nothing. They count as single-key shortcuts, so the switch turns them off, and they never start in a text field or over a menu or dialog. `?` opens the sheet with every shortcut and a search. A sequence has no `aria-keyshortcuts`, which cannot say "then".

## Buttons

- **Icon-only buttons** (More, Create issue, sidebar toggle) always have an `aria-label` with the action ("More", "Create issue") **and** a tooltip that adds the shortcut ("Create issue `C`").
- The visible shortcut hint on a labeled button is decorative for screen readers; expose the shortcut with `aria-keyshortcuts` instead. It is drawn by a pseudo-element (`ShortcutHint`, `content: attr(data-shortcut-hint) / ""`), so it is not text content and the visible label is the start of the name (Label in Name, WCAG 2.5.3).
- Disabled buttons use `disabled` (or `aria-disabled` when they must stay focusable to explain why).

## Inputs and fields

- A visible `<label>` for every input. A placeholder never replaces a label (the search input has no visible label, so it carries `aria-label="Search issues"`).
- Error: `aria-invalid="true"` and `aria-describedby` pointing at the message under the input. The message says what to do ("Use 2–5 letters"); the red edge alone never signals an error. Validate on blur or submit, not on every keystroke.
- Focus: the 2 px `focus-ring` on the field's edge (offset −1 px). Hover only strengthens the edge (`text/tertiary`); the fill never changes, because `surface/hover` under `border/input` drops below 3:1.
- Disabled uses `disabled` and leaves the tab order. `/` opens the search step of the command menu from outside a text field; `Esc` closes it, or goes back one step when the step was opened from the menu.
- A field asks the browser for no suggestions (`autocomplete="off"`) unless it asks for the person's own details (`email`, `name`, `organization`, `one-time-code`); email and address fields are not spell-checked.
- Phone web: text in a field is at least 16 px (titles are larger already), so iOS does not zoom the page when the field takes focus.

## Pickers

- Pattern: the filter input is `role="combobox"` with `aria-expanded` and `aria-controls`; the list is `role="listbox"`, items `role="option"` with `aria-selected` for the checked value. The labels picker adds `aria-multiselectable="true"`.
- Focus stays in the filter input. The active item (moved with `↑` / `↓`, or the first match while typing; `J` / `K` type letters here, because focus is in the filter) is announced through `aria-activedescendant`, and shown by `surface/overlay-hover` and, for keyboard users and in forced colors, a 1 px `accent/focus` outline, so it is not tint alone for them.
- `Enter` picks. Status, priority and assignee close on pick; labels stay open and toggle the check. `Esc` closes and returns focus to the trigger; a picker opened on a list row or a board card returns it to the row or card, which announces its whole name with the new value. `Tab` doesn't leave the popover.
- Checked is the check icon, not color. Disabled options use `aria-disabled="true"` and are skipped by the arrows ("Create label" while offline, with the line "Needs a connection").
- "No results" is plain text in a polite live region.

## Menus and command menu

- **Menu:** `role="menu"` with `role="menuitem"` rows and roving focus. `↑` / `↓` or `J` / `K` move, `Enter` runs, `→` opens a submenu and `←` closes it, `Esc` closes and returns focus to the trigger. Disabled items use `aria-disabled="true"` and are skipped. The active row is shown by `surface/overlay-hover` and, for keyboard users and in forced colors, a 1 px `accent/focus` outline.
- **Context menu of rows and cards** (#694): the same menu, opened on a row or card by right-click, long press, `Shift+F10` or the `ContextMenu` key; from the keyboard the first row is active at once, and focus returns to the row or card. Beside the rows those keys and a right-click keep the browser's own menu. One choice of a list (status, priority, assignee, cycle) is a `menuitemradio`, a label a `menuitemcheckbox`. On a touch screen a long press on a board card opens the menu when the finger lifts, and moving drags the card instead. Everything in the menu is also in the command menu, so neither gesture is the only way.
- **Destructive item:** `picker/item` `Tone=danger`: `danger/text` plus the verb in the label ("Remove Ana", "Sign out"); the red is never the only signal. A removal opens a confirm dialog.
- **Copy actions** (Copy issue ID, Copy link, Copy prompt) are menu items and command-menu items; each confirms with a polite toast ("Issue ID copied", "Link copied", "Prompt copied").
- **Command menu:** `role="dialog"` with `aria-modal="true"` and an accessible name ("Command menu"). The input is a combobox, the list a listbox with `aria-activedescendant`, groups are `role="group"` labelled by their `command/group`. Focus is trapped, and restored to where it came from on close. "No results" is plain text in a polite live region. Nested step: the step name is part of the input's accessible name ("Move to project, Find a project…"). The step chip (`command/step-chip`) is a button whose accessible name starts with its visible step name, then "back" ("Blocked by, back"), with a visible focus ring; activating it, `Esc` or `Backspace` on an empty query goes back one step. The scrim behind the menu is decorative (`aria-hidden`); clicking it closes the menu.
- **Contrast (#35, by script, both modes):** group label, placeholder, "No results" and footer hints `text/tertiary` on `surface/overlay` 5.07 / 5.27 and on `surface/overlay-hover` 4.65 / 4.66; item text and the step chip at least 5.45; status icons on overlay, hover and pressed at least 3.00 (light). Step chip: label `text/secondary` on `surface/overlay-hover` 6.23 / 5.77, `text/primary` on `surface/overlay-pressed` (hover and pressed) 11.87 / 14.96; focus ring on overlay 7.88 / 3.80. One failure, fixed: light `danger/text` on `surface/overlay-hover` and `surface/overlay-pressed` was 4.28 and 4.08, so it moved from `#D03A28` to `#C2331F` (now 4.90 and 4.63; dark 4.92 and 4.65). The tightest text pair is light `danger/text` on the pressed fill (4.63). Disabled is exempt. The menu edge and dividers are decorative.

## Feedback

- **Toast:** `role="status"` in a polite live region, the same text as shown. Both regions carry `aria-live` as well, so a modal dialog does not hide them. Only a rollback that needs action uses `role="alert"`. Timer pauses on hover and focus; the action button is reachable with `Tab` while the toast shows. A rollback names the issue (WEB-42) and the reason.
- **Dialog:** `role="alertdialog"` for the destructive confirm, `role="dialog"` otherwise, `aria-modal="true"`, labelled by the title and described by the body. The `overlay/scrim` behind it is decorative and inert; a click on it does not confirm anything. Focus is trapped, starts on the least destructive button (Cancel) in the destructive dialog, on a coarse pointer starts on the dialog itself rather than on a form's field, so the keyboard does not cover it (the new issue dialog is the exception: typing the title is its task), and returns to the trigger on close (a dialog opened from a row's menu returns it to the row's "⋯"). `Esc` cancels. In a form dialog a refused submit scrolls the first problem into view.
- **Tooltip:** `role="tooltip"` linked with `aria-describedby`; the shortcut is also exposed with `aria-keyshortcuts` on the control. It appears on keyboard focus, is dismissible with `Esc` and stays while hovered (WCAG 1.4.13).
- **Skeleton:** the list has `aria-busy="true"`, the bars are `aria-hidden`; nothing is announced. With reduced motion there is no shimmer: the bars are static.
- **Toast position:** bottom-right, so it never covers the sidebar footer and the sync indicator.
- **Contrast (#36, by script, both modes):** toast, title and tooltip text `text/primary` on `surface/overlay` 13.69 / 17.91; icons, body and the text button `text/secondary` 6.80 / 6.53; the rollback icon and `button` `Type=danger-text`: `danger/text` on overlay 5.36 / 5.55, hover 4.92 / 4.90, pressed 4.65 / 4.63 (`danger-text` on the panel 6.21 / 5.55); the filled `Type=danger` button (2026-12-07): `danger/on-button` (white) on `danger/button` 5.55 / 5.55, on hover 4.86 / 6.98, on pressed 6.98 / 8.79, focus ring on the overlay 7.88 / 3.80; keycap `text/tertiary` on `surface/raised` 5.44 / 5.27; "Make public" 9.51 / 5.55. The earlier failure (light 4.07 on a pressed secondary button) is fixed by `Type=danger`, which presses with `surface/overlay-pressed`. All `danger/text` pairs were re-run on 2026-12-07 in both modes: no failures. Skeleton bars (`surface/skeleton` on panel, 1.49 / 1.43) are decorative placeholders, hidden from assistive tech. The scrim is decorative: the level-3 surface stands 1.25 / 2.06 above the scrimmed panel and keeps its `shadow/overlay` ring.

## Board

- Columns are `role="group"` labelled by their heading (status name and count). Cards are list items with `aria-roledescription="draggable issue"`; the selected card holds focus (one roving `tabindex`), so the selection is announced like in the list.
- Keyboard drag: `Space` picks up, `↑` `↓` `←` `→` move, `Space` drops, `Esc` cancels and returns the card. Each step is announced in the polite live region ("Picked up WEB-42", "Moved to In Review"). A drop into a status the active filter leaves out says so ("WEB-42 moved to Done, hidden by the filter."), because the card leaves the board and this is the only place the person hears where it went (#450). The arrows choose the status (a column sorts itself by priority, then newest, so `↑` `↓` choose nothing and say so); the card stays where it is, lifted, and the target column shows its tint and insertion line. While a card is up, `Enter`, `S` `P` `A` `L` `I` and the selection keys wait. The pickers open below the selected card. Everything the mouse drag does is possible without it (success criterion 5).
- Not color alone: the selected outline, the focus ring and the insertion line are shapes; the dragged card also lifts (shadow). The drop target is the lane tint plus the insertion line (no outline since 2026-12-07).
- **Card details:** the due date, sub-issue count and comment count are text with an icon, read as "Due Dec 12", "2 of 5 sub-issues done", "3 comments" (icons `aria-hidden`). Details that don't fit in the card's two rows are not shown on the card; the issue view has them all.
- **Contrast (#37, by script, both modes):** title `text/primary` ≥ 12.71 on raised, hover, selected and overlay; ID and count `text/tertiary` ≥ 4.53 (tightest: light on the selected fill 4.53; hover 4.71 / 4.57; raised 5.44 / 5.27); chip text and priority bars `text/secondary` ≥ 5.60; status icon and label dots ≥ 3.08 (tightest: light `label/green` on the selected fill); `accent/focus` ring, outline and insertion line ≥ 3.30 (light on the hover fill), 3.26 on the selected lane, 3.48 on the page. The ghost slot's dashed edge (`border/strong`, 1.33 / 1.34) is decorative. Card details: text `text/tertiary` ≥ 4.53 (raised 5.44 / 5.27, selected 4.84 / 4.53, dragging 5.07 / 5.27), icons `text/secondary` ≥ 5.60.

## Issue view

- **Structure:** the title is the page `h1`; Properties is a description list whose values are buttons that open the pickers (`aria-haspopup="dialog"`: the popover holds the filter combobox and its listbox); description and comments are regions with headings; Activity is a list with the heading "Activity". New comments and changes by others are announced politely.
- **Editing:** the title, description and comments are editable in place with the same ring as other fields; Esc leaves the field without losing the text. A key that leaves the title or the description keeps focus there, never on the page (where the next `Tab` would start at "Skip to content"): from the title to its heading, from the description to "Edit description" (#586), which shows under the description while it has focus and takes no room, so nothing moves when focus leaves it (#682). The description has no Save button: it saves when focus leaves the field or on `⌘Enter`, silently (no announcement on success; a conflict keeps the text as a draft and is announced with the conflict notice from ADR 0002). Editing a comment keeps Save comment and Cancel.
- **Header actions:** "Copy prompt" is a labelled button; "⋯" is an icon-only button named "More" with a tooltip, opening the issue menu. Each copy confirms with a polite toast.
- **Properties:** Created by is plain text in the description list (not a button, not focusable). Due date is a button like the other values.
- **Sub-issues:** a region with the heading "Sub-issues"; the progress reads "1 of 3 sub-issues done"; rows are links (status name, ID, title) with an inset focus ring; "Add sub-issue" and "Add existing issue…" (#451, which continues in the command menu's step, focus back on it when the menu closes) are buttons. The composer has a visible label ("Add a comment" as `aria-label`), and the disabled Comment button uses `aria-disabled` while the field is empty. `⌘Enter` sends.
- **Edit and Delete** appear on hover and on keyboard focus within the comment (not hover-only). Delete opens the confirm dialog (#36).
- **Contrast (#38, by script, both modes):** value and body text `text/primary` ≥ 12.71; names, times, placeholder and hints `text/tertiary` ≥ 4.57 on panel, hover, raised and the property hover fill (`surface/chip-hover` 4.71 / 4.57, panel 5.87 / 5.27); `text/secondary` ≥ 5.60; status icon ≥ 3.20 (light, on selected); ring ≥ 3.30; `border/input` 3.50 / 3.31 on the panel. One failure, fixed: the pressed property row used `border/default`; it now uses `surface/selected` (`text/tertiary` 4.84 / 4.53, lowest status icon 3.20). Sub-issues: ID `text/tertiary` on panel 5.87 / 5.27 and on hover 5.32 / 4.74, title `text/primary` on hover ≥ 14.34, status icons on hover ≥ 3.35 (light In Progress), focus ring on panel 9.12 / 3.80; Created by `text/secondary` on panel 7.87 / 6.53; avatar initials white on `avatar/1` 5.51 and `avatar/2` 5.63.

**Matched words in the command menu (#460):** a `<mark>` inside the option's text, built from text nodes (never HTML). The option's name is the same text with or without it, so a screen reader reads the row once, and focus stays in the input. It is `accent/text` (dark 9.57 on `surface/overlay`, 8.77 on `surface/overlay-hover`, 8.30 on `surface/overlay-pressed`; light 5.55, 4.90, 4.64) and semibold, so it is not colour alone; text in a `<mark>` in the snippet is small text (`type/small`) and the lowest pair still passes 4.5. No animation, so `prefers-reduced-motion` changes nothing. Checked by axe in the e2e spec `accessibility.spec.ts` ("Command menu: highlighted results").

**Editor tools (#698):** the `#`, `:` and `/` lists are the mention picker's combobox pattern with their own names ("Issues", "Emoji", "Commands"); the same keys work in all four. The formatting toolbar is a `role="toolbar"` named "Formatting", shown only while text is selected. Its buttons never take focus and are not tab stops, so `Tab` still leaves the field: every one of them has a keyboard way, a shortcut (`⌘B`, `⌘I`, `⌘⇧X`, `⌘E`), the `/` menu, or the Markdown itself (a link is a URL pasted over the selection). A task box is named by the text of its item. A collapsible section is a native `details` with its title as the `summary`. An issue link reads as its status and ID ("Todo WEB-42"). An option of the `#` list says the status of its issue first. The `#`, `:` and `/` lists open only as their text is typed, so arrows and `Enter` are the field's when the caret arrives beside one that is there already.

**Mention picker (#438):** the Markdown editor's `@` list follows the combobox pattern with the field itself as the combobox. While the list is open the `textarea` has `role="combobox"`, `aria-expanded="true"`, `aria-controls` (the list), `aria-activedescendant` (the active option), `aria-autocomplete="list"` and `aria-haspopup="listbox"`; the list is a `role="listbox"` named "People" and each person a `role="option"` with `aria-selected` on the active one. Closed, the field is the plain textbox it always was, so its name and role do not change for the rest of the app (and a screen reader hears the pattern only when there is a list). Focus never leaves the field: `↓` `↑` move, `Enter` inserts, `Esc` closes the list (and stops there, so a dialog around the editor does not ask to discard), `Tab` moves on. The avatar is hidden from assistive technology; the option's name is the person's name and e-mail. A mention in a text is a chip whose accessible name is its text ("@Ada Lovelace"); it is not a link and not a tab stop. Checked by axe in the e2e spec `mention-picker.spec.ts` (list open, rendered chip, create dialog with the list open). **Open:** no live region announces "no people found" when the list closes for lack of a match, because a second `status` region in the field broke the polite-region contract of the issue view; the text just goes on as plain.

## Empty, error and sync states

- Empty and error messages are plain text in the main region; the page title is the `h1` and, for the Not found page, also the document title. The action is a normal button reachable first with `Tab`.
- **Sync indicator:** the sidebar line and the header line (shown while the sidebar is collapsed or hidden below 1024 px, #441) are visual only and not live regions, so a screen reader meets the text where it reads the page and nothing is said twice; `SyncAnnouncer`, a polite live region always in the shell, speaks for them. Below 768 px the header line is the icon alone with the words visually hidden (and a `title`). "Offline, changes will sync" (or, when only a reload starts sync again, "Sync stopped. Reload the page.") is announced once when it appears; "Syncing…" is not announced on every poll; the synced state renders nothing and announces nothing. The icon spins only without reduced motion. The line about a change that couldn't be sent (#678) has a button, "Review change", at every width, so it is never icon-only.
- **Disabled actions** while offline use `aria-disabled="true"` (not `disabled`) so the tooltip with the reason ("Needs a connection") stays reachable by keyboard.
- **App error page:** "Something went wrong" is the `h1` and document title; Reload is the first button in the tab order.
- **Contrast (#39):** sentence, body and indicator text use `text/secondary` (lowest 6.48 dark, 5.60 light over all surfaces), the title `text/primary`, the temporary ID `text/tertiary` (≥ 4.53); icons `text/secondary` ≥ 3:1. No new color pairs were introduced, so no new failures. Disabled is exempt.

## Issue list

- **Group headers** are headings that contain a button with `aria-expanded` (name: status and count, "Done 8 issues"). `Enter` or `Space` toggles. The chevron is decorative; the state is announced by `aria-expanded`, and shown by the chevron's direction, not by color.
- **Mark all as seen** is a normal button in the header, in the tab order only while it exists. After it runs, a polite live region says "Marked all as seen", and focus moves to the list so it isn't lost with the button.
- **The Inbox (#436)** is a list of rows with one roving tab stop, like the issue list: `J` `K` move, `Enter` opens the issue and marks it read, `U` toggles read and unread. A row is a labelled group whose name reads "who and what, ID and title, unread or read, date", so the dot (hidden from screen readers) isn't the only sign. "Marked as read", "Marked as unread" and "Marked all as read" are said in the shell's polite region; after "Mark all as read" focus moves to the list. The count in the sidebar is named "Inbox, 3 unread".
- **The Notifications page (#442)** is a list of four groups (`fieldset`, named by the type: "Assigned to you", "Mentions", "New comments", "Status changes"), each with two switches named "In-app" and "Email" (the `Toggle`: a native checkbox with `role="switch"`, `Space` toggles). The tab order is type by type, in-app then email. A switch applies at once and the screen reader hears the switch's own state change; there is no extra announcement. While sync is stopped the switches are `aria-disabled` and described by the line that says why, as in the other settings. **"Subscribe" / "Unsubscribe"** in the issue header is a button whose label is the action; "Subscribed to WEB-42" and "Unsubscribed from WEB-42" are said in the shell's polite region.
- **Avatars** have the person's name as accessible name; the color is never the only difference between two people.
- **Contrast (#29 auth redesign, by script, both modes, 2026-12-07):** 22 pairs, no failures. Titles `text/primary` on `surface/bg` 17.03 / 16.39; body `text/secondary` 8.46 / 5.98; footer `text/tertiary` on `surface/bg` 6.31 / 4.83; panel headline, body and shortcut labels on `surface/panel` ≥ 5.27; "New" chip `accent/text` on `surface/selected` 9.13 / 4.76; email and workspace cards on `surface/overlay` ≥ 5.07; invitation details on `surface/raised` ≥ 5.27; workspace initial on `avatar/07` 7.54; email error `danger/text` on the page 6.68 / 5.08. Non-text: `brand/mark` on the page 9.81 / 5.08, its lines 9.51 / 5.55, input edge on the page 3.76 / 3.03, focus ring 9.81 / 3.48. The grid lines are decorative. Phone inputs and buttons are 44 px.
- **Contrast (#19, by script, both modes):** group header name and count on `surface/group-header` and on the hover fill pass 4.5 (the count is `text/tertiary`, ≥ 4.57); status icons on the hover fill ≥ 3.20; the button label `text/secondary` ≥ 5.45 (pressed, light); initials on all 16 avatar swatches ≥ 5.16. No failures.

## Segmented control

- Semantics: `role="radiogroup"` with an accessible name ("View"); each segment is `role="radio"` with `aria-checked`.
- Keyboard: `Tab` enters the group on the selected segment (roving `tabindex`); `←` / `→` move **and** select; `Tab` leaves the group. No separate confirm step.
- Icon-only segments get an `aria-label` ("List", "Board") and a tooltip.
- The selected segment is marked by a raised fill (`surface/segment-selected` with `shadow/control` on the `surface/hover` track) **and** label color, not by color alone.

## Keyboard selection vs focus

- **Selection** is the list position moved with `J` / `K` (and arrows on the board): `surface/selected` + a 1 px `accent/focus` inner outline. It's where `S`, `P`, `A`, `L`, `I`, `Enter` act.
- **Focus** is the browser's keyboard focus on a control: the ring.
- In the list, the selected row also holds focus (one roving `tabindex`), so a screen reader announces the selection. The row shows the 1 px outline, not the 2 px ring.
- A row's checkbox is named "Select WEB-42" and is out of the tab order: the keyboard marks with `X` on the row.
- Selection survives opening an issue and coming back with `Esc` (F9).
- **Several issues selected (bulk edit, #453, P16).** The one selected row or card is still the position, and `X`, `Shift+J` / `Shift+K`, `Shift+click` and `⌘A` mark more: a marked row has a checked box and the `surface/marked` fill (not the tint alone), a marked card `surface/selected` with a 2 px `accent/focus` bar on its left edge, and its accessible name ends with ", selected". `aria-selected` is not used: a row is a `group` and a card a `listitem`, neither of which takes it. The count is said in the polite live region when it changes ("3 selected", "Selection cleared"); the bar that shows it is not a live region, so it is not said twice. `S P A L I` and the command menu then act on every marked issue, `Esc` clears the marks first, and the pickers name how many issues they change ("Change status of 3 issues"). Phone web has one selection and none of these keys.
- **Find in view (#706).** `⌘F` / `Ctrl+F` opens the app's field only while a list or a board is on screen and no dialog or text field has focus; pressed in that field it is the browser's find. The field is a `search` landmark named "Find in view", the number of matches is a `status`, `Enter` leaves the field for the list's keys and `Esc` closes it and returns focus. Group headers stay open while it narrows (`aria-disabled`).

## Never color alone

- Statuses: shape (dashed, empty, half, three quarters, check, ×).
- Priorities: bar count, or the "!" square for Urgent; dashes for No priority.
- Labels: always the name next to the dot.
- Selection: the outline, not only the tint. Errors: text, not only red.
- Current page in the sidebar: a raised pill (shadow) and a medium-weight label, not only the accent icon; `aria-current="page"`.
- Filter toggle and Display button when on: a fill as well as the accent icon (the filter count badge and the Display dot add a shape).

## Reduced motion

With `prefers-reduced-motion` (web) or Reduce Motion (native): every animation becomes an **opacity fade with the same duration**. No scale, slide or spin; the sync icon doesn't rotate. See [tokens](tokens.md#motion).

## Touch targets

| Platform | Minimum |
| --- | --- |
| iOS, iPadOS | **44 × 44 pt** hit area. Visual size can stay smaller (e.g. a 16 px icon in a 44 pt button). |
| Phone web | Rows 44 high (layout rule); buttons get a 44 px hit area. |
| Desktop web, macOS | Dense sizes from the tokens (28 px controls, 36 px rows); keyboard is the primary input. |

In code, phone web gets the 44 px hit area from the `touch-target` utility (`apps/web/app/globals.css`, below 768 px only): a transparent box centered on the control, so its visual size does not change. `Button` and `IconButton` have it; other small controls (row cells, filter chips, the breadcrumb's team link) add it or pad their own box. An ancestor with `overflow` shorter than 44 px clips the box. Check it in a browser at 390 px (the phone-width item of the checklist below): measure each control and its `::before`. A checkbox row has it too; a stack of them keeps its lines 44 px apart.

A tap on a control is answered at once (`touch-action: manipulation`) with the app's own tint. Dialogs, sheets and menus keep their scrolling to themselves (`overscroll-behavior: contain`), and a sideways swipe on the board does not go back a page. All of it is in `globals.css`.

## Screen readers

| Element | Announcement |
| --- | --- |
| Issue row | "WEB-42, Issue title, In Progress, High" (ID, title, status, priority); then assignee, labels, date as secondary info |
| Status icon | Accessible name = status name ("In Progress"); never decorative |
| Priority icon | Accessible name = priority name ("High", "No priority") |
| "New" marker dot | "New assignment" (glossary) |
| Sidebar count | "My issues, 3 new" |
| Icon-only button | Accessible name + tooltip with the shortcut ("Create issue `C`"); decorative icons `aria-hidden` |
| Keycap | Read as the key name ("Command K"), not the symbol |

**Live regions**
- **Optimistic updates:** a polite live region confirms the change ("Status set to Done", "Priority set to High", "Assigned to Ana", "Labels: Bug, UI"). It is one region in the shell (`OwnChangeAnnouncer`, fed by `announce()`), said once the change is accepted by whichever way it was made: a picker, the command menu or the `I` key. Only your own change: a pull is not announced here (the issue view says what a pull changed in its own region), and a poll or sync says nothing. A rollback is announced in the same region, using the toast's text ("Couldn't save: you no longer have access").
- **Sync status:** "Offline, changes will sync" is announced politely, once, when the connection drops. When sync stops until a reload, "Sync stopped. Reload the page." is announced once in its place; a field the person is in shows its own line but does not say it over that one. "Syncing…" isn't announced on every poll. When everything is synced the indicator disappears and nothing is announced (there is no wording for the synced state, glossary). When a change couldn't be sent, "Sync stopped. A change couldn’t be sent." is announced once. Its dialog starts on "Close"; each "Copy" button is named for its text and change ("Copy comment: New comment on WEB-12 …"); after discarding, "Change discarded." (or "N changes discarded.") is announced and focus goes to the main region. A new device told to wait for its first sync hears, once, the sentence its page shows ("The server is busy. Your workspace will load here when it is your turn.").
- **Toasts** use `role="status"`; only errors that need action use `role="alert"`.

**Structure (web):** list rows are labelled groups with one roving tab stop, without `aria-selected`; group headers are headings; the board uses columns with headings and announces moves ("Moved to In Review").

## Native (later)

- **VoiceOver:** the same labels as above (`accessibilityLabel`, `accessibilityValue`); rows are one element with custom actions (Set status, Assign to me) matching the swipe actions.
- **Dynamic Type:** text styles map to SF Pro text styles and scale; rows grow in height instead of truncating the title.
- **Reduce Motion, Increase Contrast, Bold Text:** respected through the system settings.
- **Full Keyboard Access** on Mac and iPad, with the same shortcuts (platform differences).

## Testing checklist

Run before a page or component is called done. The screen-by-screen run, with its findings, is in the [accessibility checklist](accessibility-checklist.md); the automated part is axe in the [end-to-end tests](../guides/setup.md#end-to-end-tests) (`apps/e2e/tests/accessibility.spec.ts`, #217).

- [ ] Every action reachable and usable with the keyboard only (success criterion 5); focus is always visible.
- [ ] Focus order matches the visual order; dialogs trap and restore focus.
- [ ] New colors checked for contrast in **both** modes on every surface they sit on (4.5 text, 3.0 non-text).
- [ ] Nothing depends on color alone (check in grayscale).
- [ ] Screen reader (VoiceOver on Safari, NVDA on Firefox) reads rows, icons, the "new" marker and toasts as specified.
- [ ] Optimistic change and rollback are announced.
- [ ] Reduced motion: only fades.
- [ ] Browser zoom 200 %: no lost content or overlapping text.
- [ ] Phone width: touch targets 44, no horizontal scroll.
- [ ] Automated check (e.g. axe) passes with no serious issues.
