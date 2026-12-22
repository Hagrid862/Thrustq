# Screen prototypes

> Epic: [#5 Screen prototypes](https://github.com/Hagrid862/Thrustq/issues/5) · Figma: [Thrustq](https://www.figma.com/design/bCBodUacDyUvydVExG1ekZ/Thrustq)
>
> One Figma page per issue, Dark with key screens in Light, one clickable flow each. Components: [components.md](components.md). **Approved by Nikodem on 2026-12-07** ([#5](https://github.com/Hagrid862/Thrustq/issues/5)), including the points listed as **open** below: they were defaults chosen where the docs were silent, and are now accepted. Red "Needs Nikodem's approval" annotations still in Figma are out of date.

Shell used by the desktop prototypes: Shell C (sidebar, header card, content card) as in the issue list (#19). Contrast: the pairs the screens use are checked by script in both modes, with no failures.

## Issue list (#19, done)

Page "Prototype: Issue list" (`16:10846`). Spec in [components.md](components.md#issue-list-19).

## Issue view (#20)

Page "Prototype: Issue view" (`18:21338`), flow "Issue view". Spec and the ten applied defaults in [components.md](components.md#issue-view-prototype-20-ready-for-approval).

## Board (#21)

Page "Prototype: Board" (`19:28484`), flow "Board": default (Dark, Light), dragging, status picker on a card, refused move, filtered, empty project, loading. Keys and drag rules: [components.md](components.md#board-card-and-column-37-page-components-21604).

Open:
1. All six statuses are columns, scrolling sideways; Done and Canceled are not collapsed.
2. Inside a column: by priority, then newest. No manual ordering; a drop changes only the status.
3. "+" in a column header opens quick create with that status.
4. A filtered board keeps every column ("No issues" in empty ones).
5. An empty project shows the list's empty state, not six empty columns.

## Command menu and quick create (#22)

Page "Prototype: Command menu" (`23:35562`), flow "Command menu": `⌘K` menu (Dark, Light), filtered, Move to project step and confirmation, no results; quick create empty, typed, project picker, expanded (Dark, Light), created toast, no team, discard confirmation. Component: [create-issue](components.md#create-issue-22).

Open:
1. Quick create expands with an "Add details" `⇧Enter` button (F6 says "C then expand", not how).
2. Quick create opens at the command menu's position with a scrim, not as a centred modal.
3. With no team, `C` and the Create issue button show the F7 sentence as a toast.
4. `Esc` with content uses the destructive dialog "Discard this issue?" with "Discard issue"; drafts are not saved.

## Navigation (#23)

Page "Prototype: Navigation" (`23:44105`), flows "Navigation", "Navigation · iPhone", "Navigation · phone web": sidebar (project, My issues, Light), collapsed, peek, workspace menu, 900 px overlay; iPhone tabs (My issues Dark and Light, Projects, Search, Settings); phone web list and drawer. iOS uses the tab bar (D-N1), not a drawer. Components: [mobile navigation](components.md#mobile-navigation-23).

Open:
1. At 768–1023 px the overlay sidebar has no scrim and closes on outside click or `Esc`.
2. Phone rows show priority, ID, status, title and the new dot; labels, assignee and date are hidden.
3. The iPhone Settings tab holds the workspace and Sign out. "Invite people" is at the bottom of the sidebar (approved by Nikodem) and in `⌘K` (#586), so iPhone, which has neither, has no invite entry.
4. The iPhone Projects tab is one list of teams with their projects, with no separate team screen.

## Filters and saved views (#24)

Page "Prototype: Filters" (`23:48937`), flows "Filters and saved views" and "Filters panel · Light". The filter UI is the **right-side filters panel** (chosen by Nikodem; the earlier dropdown menus are retired): start `23:48938`, panel open without filters `32:71483`, values picked with chips `25:65839`, Priority expanded `25:69779`, panel closed with chips `23:49440`, board with the same filters `38:72702`; saved views: name popover `23:51186`, open view `23:51486`, panel on a saved view `38:72202`, changed view `23:51790`, view menu `23:52086`, delete `23:52493`, no results `23:52804`. Light: panel open `25:70342`, Priority expanded `25:70406`, panel closed `23:53097`, saved view `23:53143`. Rules: [filters and saved views](components.md#filters-and-saved-views-24).

Approved by Nikodem:
1. "Save view" sits in the filter bar and opens a popover with one name field.
2. A saved view stores scope, filters and layout; the sidebar section is hidden until one exists; the header shows only the view name.
3. Changed filters are not saved automatically: "Update view", with "Save as new view" in the header menu.
4. Deleting a saved view asks for confirmation.
5. Filters live in a right-side panel of collapsible sections; collapsed sections are remembered per browser (per account is post-MVP, #41).

Narrow forms ([layout](layout.md#filters-panel)): width 900 closed `38:75828`, overlay `38:76115` (Light `38:76554`); phone web list `38:76624`, drawer `38:77056` (Light `39:77826`, `39:77760`); iPhone list `39:78066`, filter sheet `38:77449` (Light `39:78099`, `39:77793`).

Open:
- At 768–1023 px the panel is an overlay with a scrim, close and "Show N issues".
- Phone web uses a 320 px drawer; chips show above the list, without Save view.
- The iPhone filter sheet has the same five sections.

The issue list and board prototypes open the same panel (`38:74133`, `38:74198`), and every Filter button in the file is `filter/toggle`.

## Empty, loading and error states (#25)

Page "Prototype: States" (`23:53605`), flow "States" (click to step through): first run, My issues empty, no results, no team, skeleton rows, offline with a temporary ID, action that needs a connection, syncing, rejected change, not found, app error, blocked clipboard; first run, offline and not found also in Light. All use the existing [empty and error state](components.md#empty-and-error-states-39-page-components-21604) and [feedback](components.md#feedback-36-page-components-21604) components.

Open:
1. Not found renders inside the app shell; "Something went wrong" replaces the whole window.
2. Skeleton rows appear only when the first load takes longer than 150 ms.
3. An issue created offline differs only by its temporary ID `WEB-?`.

## Mobile variants (#26)

Page "Prototype: Mobile" (`23:58667`), flow "Mobile": list, issue view, status sheet, writing a comment, quick create sheet, created toast, phone web project list; list, issue view and quick create also in Light. Built from `mobile/header`, `mobile/tab-bar` and the desktop components. Phone web edits only status and comments (D-N3).

Open:
1. All issue properties are listed under the title, before the description, with a 44 px row pitch.
2. Pickers open as floating bottom sheets (inset 8 px), without shortcut hints.
3. Quick create is a floating sheet above the keyboard, inset 8 px; "Add details" turns it into a full-screen form.
4. iPhone creates from the header "+", with no floating action button.

## Onboarding, invitations and settings (#29)

Page "Prototype: Onboarding and settings" (`23:60097`), flows "Sign in and first run", "Invitation", "Members and settings": sign-in (email, check inbox, wrong code, expired link, invite-only), workspace, first run, create project and team (taken prefix); accept invitation (valid, invalid, wrong account, blocked); invite, members, member menu, remove, last owner, team settings, project settings, make public, make private, archive; sign-in, members and project settings also in Light. Rules: [components.md](components.md#onboarding-members-and-settings-29).

Approved by Nikodem:
1. Sign-in and invitation screens (auth redesign): split layout, form left and `auth/brand-panel` right; phones put `auth/brand-hero` above the form.
2. The automatically created first team takes the workspace name.
3. First-run hints are Create issue and Create project in the empty state.
4. Members, team settings and project settings are pages in the content card.
5. Making a project private: a "who stays" picker, then an impact dialog.
6. Archive asks for confirmation; listing and unarchiving archived projects is not designed.
7. The blocked invitation offers only "Go to My issues"; leaving a workspace has no screen.
8. `brand/mark` (teal square, three thrust lines) is a placeholder logo.
9. No password, SSO or open sign-up screens (D16, D17). Sign-up maps to the invite-only screen, forgot/reset password to link expired, verification sent to check your email.
10. The email is validated when the form is sent, not while typing.
11. The panel's "New" strip shows one release note or a fact about the step; no testimonials.
12. Phones: 44 px inputs and buttons; the hero has no product preview.
13. The invitation landing shows inviter, workspace, role and team in a details card.

**Auth redesign (2026-12-07).** Desktop: sign in (Dark, Light, email not valid `25:69536`), check your email (Dark, Light `25:69372`), wrong code, link expired, invite-only, accept invitation (Dark, Light `25:69451`), invalid, wrong account, blocked. Phones (390 × 844, row at y 6600): sign in `25:69105` (flow "Sign in · iPhone"), check your email `25:69139`, link expired `25:69170`, invite-only `25:69201`, accept invitation `25:69232`, and Light sign in `25:69295` and accept invitation `25:69326`. Existing flows and their links are unchanged. Components: [components.md](components.md#auth-components-new-section-auth-components-2364751-on-the-29-page).

**Sign-in words (2026-12-22, #373).** The build's words stay where the sign-in frames draw other ones: [components.md](components.md#onboarding-members-and-settings-29).

**Invite people (after review).** The entry is at the bottom of the sidebar, and owners also find it in `⌘K` (#586; the review had removed it from the command menu). Members, team and project settings have no invite button, and iPhone has no entry. Open: the invitation is scoped to the page you are on.
