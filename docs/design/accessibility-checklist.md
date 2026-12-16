# Accessibility checklist

> Issue: [#218 Manual accessibility checklist over every screen](https://github.com/Hagrid862/Thrustq/issues/218), part of [#138](https://github.com/Hagrid862/Thrustq/issues/138) · Target: [accessibility.md](accessibility.md) (WCAG 2.2 AA) · Screens: the [screens and states inventory](../product/user-flows.md#screens-and-states-inventory)
>
> **Run on 2026-12-13** against the production images (`compose.smoke.yaml` + `compose.e2e.yaml`, the stack of the [end-to-end tests](../guides/setup.md#end-to-end-tests)), in Chromium (Playwright), signed in as a real first user, at 1280 × 720 unless a row says otherwise. Keyboard, focus, names and motion were driven and read from the browser (`Tab`, key presses, `getComputedStyle`, `document.getAnimations()`, the accessibility tree snapshot); contrast is axe in both colour modes plus the token numbers of [accessibility.md](accessibility.md). **No screen reader was run** (no VoiceOver or NVDA): "name" means the accessible name and role in the accessibility tree, which is what a screen reader reads, not how it sounds. Do that run on a device before a release (the last item of the [testing checklist](accessibility.md#testing-checklist)).

Automated checks ([#217](https://github.com/Hagrid862/Thrustq/issues/217), added by pull request [#394](https://github.com/Hagrid862/Thrustq/pull/394): `apps/e2e/tests/accessibility.spec.ts`, which merges before this one) run axe on most screens in CI, both modes, and fail on serious and critical findings. This list is what axe cannot say.

## How to read the table

| Mark | Means |
| --- | --- |
| ✓ | Walked, as expected |
| ✓ axe | Not walked by hand beyond a look; axe passes in both modes, and the accessibility tree was read |
| F*n* | A finding, below |
| — | Does not apply to this screen |
| ○ | **Not walked in this pass**, with the reason under the table |

Columns: **Keys** = every action reachable with the keyboard alone, no trap; **Focus** = order follows the visual order and the ring is visible; **Names** = roles and names in the accessibility tree; **L / D** = contrast in light and dark (axe `color-contrast`, plus the numbers recorded for the component in [accessibility.md](accessibility.md)); **Motion** = `prefers-reduced-motion: reduce`; **200 %** = 640 CSS px wide (1280 px at 200 %): no loss of content, no horizontal scroll; **Phone** = 390 px: 44 px targets, no horizontal scroll.

## The screens

| Screen | Keys | Focus | Names | L / D | Motion | 200 % | Phone | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `[SHELL]` sidebar, header, sync line | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | Skip link first, then sidebar, header, content. Resize handle shows a 2 px `accent/focus` bar on focus |
| `[LIST]` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | One roving tab stop for the rows; `J` / `K`, `Enter`, `Esc` keep the selection. F2, F3 |
| `[MYISSUES]` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | Empty state read: "Nothing assigned to you." The "new" marker dot was not seen (needs a second user): ○ 1 |
| `[BOARD]` | ✓ | ✓ | ✓ | ✓ | ✓ | F4 | F4 | Columns are groups with a heading and a list; `Space`, `→`, `Space` moves a card and says "Picked up ACM-1…", "Over Todo.", "Moved ACM-1 to Todo." |
| `[ISSUE]` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | Title `h1`, Properties, Description, Sub-issues, Activity as regions. Tab order: header actions, title, properties column, description, sub-issues, comment. F2 |
| `[CREATE]` collapsed and expanded | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | Focus starts in Title and the dialog loops (`Tab` ×14 never leaves it). `Tab` in the title opens the project picker (a shortcut by design); `Esc` closes it onto the chip, and `Tab` goes on to Add details, Create issue. F1 |
| `[CMDK]` root, no results | ✓ | ✓ | ✓ | ✓ | ✓ | — | — | Combobox plus listbox, groups named. Focus stays in the dialog with `Tab` and `Shift+Tab`; the rest of the page is `aria-hidden`. Does not open on phone web (known, progress doc) |
| `[MOVE]` | ○ 2 | ○ | ○ | ○ | ○ | ○ | — | |
| `[SEARCH]` | ○ 3 | ○ | ○ | ○ | ○ | ○ | — | |
| `[FILTERS]` panel and chips | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | `complementary` "Filters", header buttons with `aria-expanded`, checkboxes. The chip's × was 16 px: fixed, F5 |
| `[SAVEDVIEW]` | ○ 4 | ○ | ○ | ○ | ○ | ○ | ○ | |
| `[PICKER]` status, assignee, labels | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | Combobox with listbox, options `selected`, "No results" in a status region. F3 |
| `[SIGNIN]` email, check your email, wrong code, invite-only | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | `h1` per state, labelled fields, the wrong-code message is text and keeps focus in the field |
| `[SIGNIN-CONFIRM]` | ✓ axe | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | One button; the token leaves the address (e2e test) |
| `[WS-CREATE]` | ✓ axe | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | |
| `[INVITE]` dialog | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | Labelled, `aria-modal`, loops, `Esc` returns focus to "Invite people" |
| `[INVITE-ACCEPT]` | ○ 5 | ○ | ○ | ○ | ○ | ○ | ○ | |
| `[WS-MEMBERS]` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | Role button names the person ("Owner, change role of …"). Remove dialog not walked: ○ 6 |
| `[TEAM-CREATE]` / `[TEAM-SETTINGS]` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | |
| `[PROJECT-CREATE]` / `[PROJECT-SETTINGS]` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | |
| Confirm dialog | ○ 6 | ○ | ○ | ○ | ○ | ○ | ○ | |
| Toast | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | `status` region. The "Open" button was nameless of context: fixed (F6) |
| Empty states | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | Empty list, My issues, no results |
| Loading state (skeleton) | ○ 7 | ○ | ○ | ○ | ○ | ○ | ○ | |
| Not found | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | `h1` "Not found", link "Go to My issues". The document title was the address: fixed (F7) |
| App error | ○ 8 | ○ | ○ | ○ | ○ | ○ | ○ | |
| Offline states | ○ 9 | ○ | ○ | ○ | ○ | ○ | ○ | |
| Narrow screen | — | ✓ | ✓ | ✓ | — | — | ✓ | List, My issues, issue view and settings at 390 px: no horizontal scroll, 44 px boxes. The List / Board switch is gone on a touch phone by design (list only, layout.md); with a mouse at this width it stays (F4, #390) |

**Not walked, and why**

1. The "new" marker needs a second person to assign an issue to the first. The `[MYISSUES]` row in [accessibility.md](accessibility.md) states the name ("New assignment"); no test checks it.
2. to 4. Move to project, Search and Saved views are reached from menus and the command menu that need more data than the run had (two projects, a saved view). They share the pickers, the command menu and the dialogs walked above.
5. An invitation link needs a second account.
6. The confirm dialog (remove a member, delete a comment, make private) needs a second member or a comment on a second user's issue.
7. The skeleton shows for a few milliseconds on a local stack. The component test covers `aria-busy` and the static bars.
8. The app error page needs an injected error. It is covered by `app-error.test.tsx`.
9. Offline needs the network cut in the browser. The `SyncAnnouncer` and the disabled-with-reason buttons are covered by component tests only.

## The screens added after the MVP

> Issue: [#459](https://github.com/Hagrid862/Thrustq/issues/459), epic [#416](https://github.com/Hagrid862/Thrustq/issues/416). **Automated only: not walked by hand.** The table above is the walk of 2026-12-13 and has none of these screens. These were added by the post-MVP issues, each with its own end-to-end test, and the list below says what those tests check: axe in the light and the dark mode (the same rule set as #217, serious and critical findings fail the test), and, where a test starts the mouse guard, that the flow worked with the keyboard alone (no `mousedown`, `pointerdown` or positioned `click`). Nobody walked the focus order, `prefers-reduced-motion`, 200 % zoom, the phone width or a screen reader on them, so those columns of the table above are **not** claimed for these screens: the next pass of this checklist should add them.

| Screen | Test | Axe, light and dark | Keyboard only, with the mouse guard |
| --- | --- | --- | --- |
| Inbox (list, empty) | `inbox.spec.ts` | with notifications, everything read, empty | `⌘K` "Go to Inbox", `J`, `Enter` (opens the issue and marks it read), `Esc`, `U` (unread and read), "Mark all as read" in `⌘K` |
| Notification preferences, Subscribe on an issue | `notification-preferences.spec.ts` | the page with the defaults, with some off, as another person; the issue view subscribed and unsubscribed | the switches, "Unsubscribe" in the issue header, "Subscribe" in `⌘K` |
| Unsubscribe page (`/unsubscribe`) | `accessibility.spec.ts` | a link with no token, the question, a token the API does not know | — (one button) |
| Cycles: team settings, the picker in the issue view | `cycles.spec.ts` | the Cycles section of team settings, the Set cycle picker | the Cycle row, `Enter`, type, `Enter`; "Remove from cycle" and "Add to cycle…" in `⌘K` |
| Cycle page (list, board, empty), Cycles page | `cycles.spec.ts` | list, board, an upcoming cycle with no issue, the Cycles page | `J`, `S`, "Done" on a row of a cycle |
| Relations in the issue view, the blocked mark in the list | `accessibility.spec.ts`, `issue-relations.spec.ts` | the Relations block, the issue list with the blocked mark | add and remove a relation from the keyboard (`issue-relations.spec.ts`) |
| Sub-issues: "Add existing issue…" | `accessibility.spec.ts`, `issue-parent.spec.ts` | the block with no sub-issue, the picker step of `⌘K`, the block with one | add an existing issue as a sub-issue, set and remove a parent (`issue-parent.spec.ts`) |
| Filter panel and bar: any or all, "is not", "No label", the fields of #433 (creator, cycle, due date, created, updated), the "+n" chip | `accessibility.spec.ts`, `cycles.spec.ts` | the panel with each, the chips, the bar at 760 px, the team list filtered by cycle (a match and none) | — |
| Saved view ("Save view", the view's page) | `accessibility.spec.ts` | the name popover, the view's page | — |
| API tokens page (create, the secret shown once, the list) | `accessibility.spec.ts` | none yet, the form, the secret, the list | — |
| `@` mention picker, mention chips | `mention-picker.spec.ts` | the picker in the issue and in the create dialog, a comment with a chip | the picker with the keyboard |

**Not covered, because they are not built yet:** shared views ([#444](https://github.com/Hagrid862/Thrustq/issues/444)), the webhooks settings page ([#446](https://github.com/Hagrid862/Thrustq/issues/446)) and bulk edit with its keyboard flow ([#453](https://github.com/Hagrid862/Thrustq/issues/453)). Add their rows, and their tests, in the pull requests that build them, or in a follow-up of #459.

## What was checked, and how

| Item of the [testing checklist](accessibility.md#testing-checklist) | Result |
| --- | --- |
| Keyboard only | The sign-in, create, command menu, pickers (`S` with the typed filter, `Enter`), list (`J` / `K` / `Enter` / `Esc`), board (`Space`, arrows) and the dialogs were driven with the keyboard. Every stop of a `Tab` walk of the list, the issue view and the sign-in had a visible ring, except the native calendar button inside the Due date field (the browser draws it), and the sidebar resize handle, whose focus is a 2 px `accent/focus` bar on a transparent line (a shape appears, so not colour alone). |
| Focus order and trap | Follows the visual order: skip link, sidebar, header, content. In the issue view the properties column comes before the description (it is the right column, read first). Dialogs, the command menu and the pickers hold focus (`Tab` ×14, `Shift+Tab` ×4) and give it back on `Esc`: to the "Invite people" button, to the chip (create dialog project picker), to the row (list picker). The command menu opened with `⌘K` from nowhere returns to the page start. |
| Labels and names | The accessibility tree of every screen above was read. Icon-only controls have names ("Create issue", "More", "Toggle sidebar", "Remove Status filter"), rows read "ACM-1: Fix the launch pad, Backlog, No priority, unassigned", groups "Backlog 2 issues", inputs have visible labels or a name ("Issue title", "Email", "Sign-in code"). Two empty `alert` regions and one `status` are always in the page, on purpose. |
| Contrast, both modes | axe `color-contrast` passes on every state of the e2e spec in light and dark, and the pairs in [accessibility.md](accessibility.md) were verified by script on 2026-12-06 and 2026-12-07. The ring colour is `accent/focus` everywhere (3.3 to 19 against its surface). |
| Never colour alone | Statuses have shapes, priorities bars, selection an outline, errors text, group state `aria-expanded` and the chevron's direction. Not re-checked in grayscale. |
| Reduced motion | With `reduce`: the create dialog, command menu and picker open with no animation; the group collapse, sidebar, and toast only fade (`opacity`); the sync icon does not spin. Without `reduce`: the same elements use `scale`, `translate`, `rotate` and `width`, and the icon spins (`transform`, 1 s). |
| 200 % zoom | 640 × 360 px and 320 × 256 px (400 %): list, My issues, issue view, members, settings, create dialog: no horizontal scroll, no element past the right edge. F4 for the Board. |
| Phone (390 px) | No horizontal scroll on list, My issues, issue view and settings. List rows and group headers are 44 px high (looked at in a screenshot); the segmented control's labels carry a 44 px `::before` box (measured: 49 × 44). The sidebar items are inside the drawer, not measured when closed. Other controls were not measured one by one. |
| Screen reader | Not run (see the top). Names, roles and live regions were read from the tree. Live regions seen: toast (`status`), board moves (`status`), sync (`status`). Rollbacks are toasts. F2 |
| Automated check | Axe, in CI (#217). |

## Findings

**Fixed**

| # | Where | Finding | Fix |
| --- | --- | --- | --- |
| F5 | Filter chip | The remove "×" was a 16 px button with a 24 px pseudo-element box. WCAG 2.5.8 (target size), seen by axe | The button is 24 px, negative margins keep the layout. **In #394**, not yet in `dev` when this was written |
| F6 | Toast with an action | The "Open" button of "ACM-2 created" had no context when several toasts show | `aria-describedby` points at the toast's sentence |
| F3 | Row pickers | `Esc` in a row's picker returned focus to the row, not to the "Status" button as the Pickers section said. The row announces its whole name, which is the better landing in a list | The sentence now says so |
| F1 | Group header, create dialog chips | Label in name (WCAG 2.5.3): the group header's count and the create dialog's shortcut hints were visible text outside the accessible name | The header's name is "In Progress 0 issues", and the shortcut hint is drawn by a pseudo-element with an empty text alternative, so it is not text content. Axe's rule `label-content-name-mismatch` is on again ([#391](https://github.com/Hagrid862/Thrustq/issues/391)) |
| F7 | Not found inside the shell | The document title stayed the address ("NOPE · Thrustq"), not "Not found" as [accessibility.md](accessibility.md#empty-error-and-sync-states) says | `useDocumentTitle('Not found')` (shared with the app error page) |

**Open**

| # | Severity | Finding | Issue |
| --- | --- | --- | --- |
| F2 | Moderate | A change of status, priority, assignee or labels is not announced ("Status set to Done"). Focus stays on the row; only the board and the rollbacks speak. WCAG 4.1.3 | [#389](https://github.com/Hagrid862/Thrustq/issues/389) |
| F4 | Moderate | Below 768 px (a phone, or a laptop at 200 % zoom) the List / Board switch was hidden, so the Board could not be reached. Fixed in #390: phone web (touch) stays list only by design; a narrow window with a mouse keeps the switch (icons only). `⌘K` still does not open on phone web. WCAG 1.4.4, 1.4.10 | [#390](https://github.com/Hagrid862/Thrustq/issues/390) |

## Run it again

Before a release, or after a change to a screen: run the end-to-end suite (axe, both modes), then walk the table with the keyboard, `prefers-reduced-motion` and a 640 px window, and read the screens in VoiceOver on Safari and NVDA on Firefox. Update the date at the top and the table; move a fixed finding to "Fixed" in the same pull request that fixes it.
