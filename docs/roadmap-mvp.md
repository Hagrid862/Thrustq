# MVP roadmap

> **Planning moves to Thrustq on the switch date; this roadmap is then frozen, issues stay readable.** From that date new work is planned in Thrustq, not here and not in GitHub Issues. The date is recorded in [progress-mvp.md](progress-mvp.md#how-work-is-tracked) (until it is set, this roadmap and the GitHub issues stay the source). Every Thrustq issue made by the import starts with a link back to its GitHub issue, and nothing here is deleted.

> Umbrella: [#46](https://github.com/Hagrid862/Thrustq/issues/46) MVP · Scope: [MVP scope](product/mvp-scope.md) · Architecture: [ADR 0002](architecture/decisions/0002-offline-and-sync-model.md), [ADR 0003](architecture/decisions/0003-backend-and-database.md)
>
> **Status:** planned on 2026-12-07, reviewed and split the same day. 89 ordered issues, of which 34 are umbrellas split into 74 sub-issues; 1 issue added by the review; 3 post-MVP placeholders, 12 parent issues.

The ordered list of GitHub issues that takes Thrustq from the merged setup to the MVP. The issues are the source of truth for scope and acceptance criteria. This file is the source of truth for **order**.

## How to read this

- **Order** is the sequence number in each issue title (`[012]`). Work top to bottom. An issue can start when everything in "Depends on" is merged, or as a stacked pull request on its blocker's branch.
- **Size:** S is about an hour or two, M a few hours, L most of a day for one agent. Split an L if it grows.
- **Who:** agent, Nikodem, or both. Agents open one pull request per issue into `dev`; the orchestrator merges it when CI is green and deletes the branch. Nobody but Nikodem touches `main`. Progress is tracked in [progress-mvp.md](progress-mvp.md).
- **Split:** Must, or Should (first to drop, label `should`). Later items are placeholders with the label `post-mvp`.
- "Blocked by" is also recorded as a GitHub issue dependency, and every issue is a sub-issue of its milestone's parent.
- **Umbrellas and sub-issues:** an issue that was too large for one agent and one pull request is kept as an umbrella and split into GitHub sub-issues numbered `018.1`, `018.2`. Work on the sub-issues in order; the umbrella is done when all of them are done, and nobody opens a pull request against it. An issue blocked by an umbrella waits for all its sub-issues. A letter (`038a`) marks an issue added later without renumbering.

## Parent issues

| Parent | Milestone | MVP split |
| --- | --- | --- |
| [#46](https://github.com/Hagrid862/Thrustq/issues/46) MVP | MVP | Umbrella |
| [#47](https://github.com/Hagrid862/Thrustq/issues/47) Build foundations: data, API, sync, design system and app shell | Tech Stack & Foundations | Must |
| [#48](https://github.com/Hagrid862/Thrustq/issues/48) Authentication and workspace invitations | Authentication and workspace invitations | Must |
| [#49](https://github.com/Hagrid862/Thrustq/issues/49) Teams, projects, and cycles | Teams, projects, and cycles | Partial: cycles are post-MVP |
| [#50](https://github.com/Hagrid862/Thrustq/issues/50) Issues with statuses, priorities, assignees, and labels | Issues | Must |
| [#51](https://github.com/Hagrid862/Thrustq/issues/51) List and board views | List and board views | Must |
| [#52](https://github.com/Hagrid862/Thrustq/issues/52) Command menu and keyboard shortcuts | Command menu and keyboard shortcuts | Must |
| [#53](https://github.com/Hagrid862/Thrustq/issues/53) Comments, activity, and notifications | Comments, activity, and notifications | Partial: inbox, mentions, email and push are post-MVP |
| [#54](https://github.com/Hagrid862/Thrustq/issues/54) Saved views and advanced filters | Saved views and advanced filters | Partial: advanced filters are post-MVP |
| [#55](https://github.com/Hagrid862/Thrustq/issues/55) MVP hardening and release | MVP | Must |
| [#56](https://github.com/Hagrid862/Thrustq/issues/56) API and webhooks (post-MVP) | API and webhooks | Post-MVP placeholder |
| [#57](https://github.com/Hagrid862/Thrustq/issues/57) Import from Linear / GitHub Issues / Jira (post-MVP) | Import | Post-MVP placeholder |

The Planning & Design milestone is complete (35 closed issues) and gets no new work.

## Phases

```mermaid
flowchart LR
  A["A. Foundations<br/>001 to 020"]
  B["B. Sign-in<br/>021 to 027"]
  C["C. Workspace, teams, projects, members<br/>028 to 038"]
  D["D. Invitations<br/>039 to 042"]
  E["E. Issues<br/>043 to 050"]
  F["F. List and board<br/>051 to 055"]
  G["G. Moving issues<br/>056 to 057"]
  H["H. Command menu, quick create, search<br/>058 to 061"]
  I["I. Comments and the new marker<br/>062 to 064"]
  J["J. Filters and shortcuts check<br/>065 to 066"]
  K["K. Offline states<br/>067 to 067"]
  L["L. Should items<br/>068 to 076"]
  M["M. Hardening<br/>077 to 083"]
  N["N. Deploy and release<br/>084 to 089"]
  A --> B --> C --> D
  C --> E --> F --> G --> H
  E --> I
  F --> J
  H --> K
  I --> K
  J --> L
  K --> M
  L --> M --> N
```

| Phase | Issues | What exists at the end |
| --- | --- | --- |
| A. Foundations | 001 to 020 | Schema, API skeleton, sync in both directions, coded components, the app shell |
| B. Sign-in | 021 to 027 | A person can sign in and out |
| C. Workspace, teams, projects, members | 028 to 038 | An owner can set up teams, projects and access |
| D. Invitations | 039 to 042 | People can be invited and join |
| E. Issues | 043 to 050 | Issues can be created, opened and edited |
| F. List and board | 051 to 055 | List, My issues and board with inline editing |
| G. Moving issues | 056 to 057 | Issues move between projects, old IDs redirect |
| H. Command menu, quick create, search | 058 to 061 | The keyboard-first loop works |
| I. Comments and the new marker | 062 to 064 | Discussion and assignment markers |
| J. Filters and shortcuts check | 065 to 066 | Basic filters; all Must features are in |
| K. Offline states | 067 to 067 | Connection drops are visible and safe |
| L. Should items | 068 to 076 | Should features, each droppable |
| M. Hardening | 077 to 083 | Proof: sync, access, end-to-end, accessibility, speed, security |
| N. Deploy and release | 084 to 089 | Production, monitoring, backups, acceptance |

Several tracks can run in parallel once phase A is under way: the backend track (002 to 010), the design-system track (011 to 015) and, after them, API and screen pairs inside each phase. The table's "Depends on" column says exactly what can start.

## Ordered plan

| Order | Issue | Milestone | Depends on | Size | Who |
| --- | --- | --- | --- | --- | --- |
| 001 | [#58](https://github.com/Hagrid862/Thrustq/issues/58) Merge the setup pull requests in order | Tech Stack & Foundations | none | S | Nikodem |
| 002 | [#59](https://github.com/Hagrid862/Thrustq/issues/59) Write the data model and permission rule | Tech Stack & Foundations | none | M | agent |
| 003 | [#60](https://github.com/Hagrid862/Thrustq/issues/60) API skeleton: modules, validation, errors, configuration | Tech Stack & Foundations | 001 [#58](https://github.com/Hagrid862/Thrustq/issues/58) | M | agent |
| 004 | [#61](https://github.com/Hagrid862/Thrustq/issues/61) Drizzle, migrations and the database test harness | Tech Stack & Foundations | 001 [#58](https://github.com/Hagrid862/Thrustq/issues/58) | M | agent |
| 005 | [#62](https://github.com/Hagrid862/Thrustq/issues/62) Schema: users, workspace, teams, projects and memberships | Tech Stack & Foundations | 002 [#59](https://github.com/Hagrid862/Thrustq/issues/59), 004 [#61](https://github.com/Hagrid862/Thrustq/issues/61) | M | agent |
| 006 | [#63](https://github.com/Hagrid862/Thrustq/issues/63) Schema: issues, aliases, labels, comments, activity | Tech Stack & Foundations | 005 [#62](https://github.com/Hagrid862/Thrustq/issues/62) | M | agent |
| 007 | [#64](https://github.com/Hagrid862/Thrustq/issues/64) Visibility query and permission service | Tech Stack & Foundations | 005 [#62](https://github.com/Hagrid862/Thrustq/issues/62) | M | agent |
| 008 | [#65](https://github.com/Hagrid862/Thrustq/issues/65) Sync protocol spec, shared types and test vectors **(umbrella: 008.1 to 008.2)** | Tech Stack & Foundations | 002 [#59](https://github.com/Hagrid862/Thrustq/issues/59), 001 [#58](https://github.com/Hagrid862/Thrustq/issues/58) | M | sub-issues |
| 008.1 | [#150](https://github.com/Hagrid862/Thrustq/issues/150) Sync protocol spec document | Tech Stack & Foundations | 002 [#59](https://github.com/Hagrid862/Thrustq/issues/59) | M | agent |
| 008.2 | [#151](https://github.com/Hagrid862/Thrustq/issues/151) Sync shared zod schemas, mutation registry type and test vectors | Tech Stack & Foundations | 008.1 [#150](https://github.com/Hagrid862/Thrustq/issues/150), 001 [#58](https://github.com/Hagrid862/Thrustq/issues/58), 003 [#60](https://github.com/Hagrid862/Thrustq/issues/60) | M | agent |
| 009 | [#66](https://github.com/Hagrid862/Thrustq/issues/66) Sync push: change log, named mutations, idempotency **(umbrella: 009.1 to 009.3)** | Tech Stack & Foundations | 008 [#65](https://github.com/Hagrid862/Thrustq/issues/65), 006 [#63](https://github.com/Hagrid862/Thrustq/issues/63), 007 [#64](https://github.com/Hagrid862/Thrustq/issues/64), 003 [#60](https://github.com/Hagrid862/Thrustq/issues/60) | L | sub-issues |
| 009.1 | [#152](https://github.com/Hagrid862/Thrustq/issues/152) Change log, workspace counter and the change writer | Tech Stack & Foundations | 008 [#65](https://github.com/Hagrid862/Thrustq/issues/65), 006 [#63](https://github.com/Hagrid862/Thrustq/issues/63), 003 [#60](https://github.com/Hagrid862/Thrustq/issues/60) | M | agent |
| 009.2 | [#153](https://github.com/Hagrid862/Thrustq/issues/153) Push endpoint, mutation handler framework and idempotency | Tech Stack & Foundations | 009.1 [#152](https://github.com/Hagrid862/Thrustq/issues/152), 007 [#64](https://github.com/Hagrid862/Thrustq/issues/64) | M | agent |
| 009.3 | [#154](https://github.com/Hagrid862/Thrustq/issues/154) Push batch semantics: dependent rejections and the push vectors | Tech Stack & Foundations | 009.2 [#153](https://github.com/Hagrid862/Thrustq/issues/153) | S | agent |
| 010 | [#67](https://github.com/Hagrid862/Thrustq/issues/67) Sync pull: cursor, visibility filter, purge, bootstrap, reset **(umbrella: 010.1 to 010.3)** | Tech Stack & Foundations | 009 [#66](https://github.com/Hagrid862/Thrustq/issues/66) | L | sub-issues |
| 010.1 | [#155](https://github.com/Hagrid862/Thrustq/issues/155) Pull endpoint: cursor, visibility filter and protocol version | Tech Stack & Foundations | 009 [#66](https://github.com/Hagrid862/Thrustq/issues/66) | M | agent |
| 010.2 | [#156](https://github.com/Hagrid862/Thrustq/issues/156) Pull: purge, bootstrap, reset and redacted references | Tech Stack & Foundations | 010.1 [#155](https://github.com/Hagrid862/Thrustq/issues/155) | M | agent |
| 010.3 | [#157](https://github.com/Hagrid862/Thrustq/issues/157) Pull: team, workspace and user scopes, vectors and first-sync budget | Tech Stack & Foundations | 010.2 [#156](https://github.com/Hagrid862/Thrustq/issues/156) | M | agent |
| 011 | [#68](https://github.com/Hagrid862/Thrustq/issues/68) Design tokens in code: Style Dictionary, Tailwind 4 theme, light and dark | Tech Stack & Foundations | 001 [#58](https://github.com/Hagrid862/Thrustq/issues/58) | M | agent |
| 012 | [#69](https://github.com/Hagrid862/Thrustq/issues/69) Components: buttons, keycaps, avatar, status and priority icons, chips **(umbrella: 012.1 to 012.2)** | Tech Stack & Foundations | 011 [#68](https://github.com/Hagrid862/Thrustq/issues/68) | M | sub-issues |
| 012.1 | [#158](https://github.com/Hagrid862/Thrustq/issues/158) Components: button, icon button, keycap and segmented control | Tech Stack & Foundations | 011 [#68](https://github.com/Hagrid862/Thrustq/issues/68) | M | agent |
| 012.2 | [#159](https://github.com/Hagrid862/Thrustq/issues/159) Components: avatar, status and priority icons, label and filter chips | Tech Stack & Foundations | 011 [#68](https://github.com/Hagrid862/Thrustq/issues/68) | M | agent |
| 013 | [#70](https://github.com/Hagrid862/Thrustq/issues/70) Components: inputs, fields, toggle and the picker base **(umbrella: 013.1 to 013.2)** | Tech Stack & Foundations | 012 [#69](https://github.com/Hagrid862/Thrustq/issues/69) | M | sub-issues |
| 013.1 | [#160](https://github.com/Hagrid862/Thrustq/issues/160) Headless primitive library, text input, textarea, field, checkbox, toggle | Tech Stack & Foundations | 012 [#69](https://github.com/Hagrid862/Thrustq/issues/69) | M | agent |
| 013.2 | [#161](https://github.com/Hagrid862/Thrustq/issues/161) Generic picker: combobox in a popover | Tech Stack & Foundations | 013.1 [#160](https://github.com/Hagrid862/Thrustq/issues/160) | M | agent |
| 014 | [#71](https://github.com/Hagrid862/Thrustq/issues/71) Components: menu, dialog, popover, tooltip **(umbrella: 014.1 to 014.2)** | Tech Stack & Foundations | 013 [#70](https://github.com/Hagrid862/Thrustq/issues/70) | M | sub-issues |
| 014.1 | [#162](https://github.com/Hagrid862/Thrustq/issues/162) Shared overlay layer: popover, tooltip and confirmation dialog | Tech Stack & Foundations | 013 [#70](https://github.com/Hagrid862/Thrustq/issues/70) | M | agent |
| 014.2 | [#163](https://github.com/Hagrid862/Thrustq/issues/163) Dropdown menu and context menu with shortcut hints | Tech Stack & Foundations | 014.1 [#162](https://github.com/Hagrid862/Thrustq/issues/162) | M | agent |
| 015 | [#72](https://github.com/Hagrid862/Thrustq/issues/72) Components: toast, skeleton, empty and error states | Tech Stack & Foundations | 012 [#69](https://github.com/Hagrid862/Thrustq/issues/69) | S | agent |
| 016 | [#73](https://github.com/Hagrid862/Thrustq/issues/73) Web API client from the OpenAPI contract and route protection | Tech Stack & Foundations | 003 [#60](https://github.com/Hagrid862/Thrustq/issues/60) | S | agent |
| 017 | [#74](https://github.com/Hagrid862/Thrustq/issues/74) Web local copy: IndexedDB store and in-memory indexes **(umbrella: 017.1 to 017.2)** | Tech Stack & Foundations | 008 [#65](https://github.com/Hagrid862/Thrustq/issues/65) | L | sub-issues |
| 017.1 | [#164](https://github.com/Hagrid862/Thrustq/issues/164) Local database: Dexie schema, mutation queue, cursor, version reset, full delete | Tech Stack & Foundations | 008 [#65](https://github.com/Hagrid862/Thrustq/issues/65) | M | agent |
| 017.2 | [#165](https://github.com/Hagrid862/Thrustq/issues/165) In-memory indexes and reactive selectors | Tech Stack & Foundations | 017.1 [#164](https://github.com/Hagrid862/Thrustq/issues/164) | M | agent |
| 018 | [#75](https://github.com/Hagrid862/Thrustq/issues/75) Web sync engine: optimistic mutations, queue, pull, rebase **(umbrella: 018.1 to 018.3)** | Tech Stack & Foundations | 017 [#74](https://github.com/Hagrid862/Thrustq/issues/74), 010 [#67](https://github.com/Hagrid862/Thrustq/issues/67), 016 [#73](https://github.com/Hagrid862/Thrustq/issues/73), 015 [#72](https://github.com/Hagrid862/Thrustq/issues/72) | L | sub-issues |
| 018.1 | [#166](https://github.com/Hagrid862/Thrustq/issues/166) Sync engine: mutate, shared mutators and the persistent queue | Tech Stack & Foundations | 017 [#74](https://github.com/Hagrid862/Thrustq/issues/74), 016 [#73](https://github.com/Hagrid862/Thrustq/issues/73), 009 [#66](https://github.com/Hagrid862/Thrustq/issues/66) | M | agent |
| 018.2 | [#167](https://github.com/Hagrid862/Thrustq/issues/167) Sync engine: pull loop, rebase, bootstrap and reset | Tech Stack & Foundations | 018.1 [#166](https://github.com/Hagrid862/Thrustq/issues/166), 010 [#67](https://github.com/Hagrid862/Thrustq/issues/67) | M | agent |
| 018.3 | [#168](https://github.com/Hagrid862/Thrustq/issues/168) Sync engine: rejections, purge, connection state and sync status | Tech Stack & Foundations | 018.2 [#167](https://github.com/Hagrid862/Thrustq/issues/167), 015 [#72](https://github.com/Hagrid862/Thrustq/issues/72) | M | agent |
| 019 | [#76](https://github.com/Hagrid862/Thrustq/issues/76) App shell C: sidebar frame, header card, content card, routes **(umbrella: 019.1 to 019.2)** | Tech Stack & Foundations | 014 [#71](https://github.com/Hagrid862/Thrustq/issues/71), 015 [#72](https://github.com/Hagrid862/Thrustq/issues/72), 016 [#73](https://github.com/Hagrid862/Thrustq/issues/73) | M | sub-issues |
| 019.1 | [#169](https://github.com/Hagrid862/Thrustq/issues/169) Shell C layout, route structure, Not found and error boundary | Tech Stack & Foundations | 014 [#71](https://github.com/Hagrid862/Thrustq/issues/71), 015 [#72](https://github.com/Hagrid862/Thrustq/issues/72), 016 [#73](https://github.com/Hagrid862/Thrustq/issues/73) | M | agent |
| 019.2 | [#170](https://github.com/Hagrid862/Thrustq/issues/170) Sidebar collapse, peek, tablet overlay and phone drawer frame | Tech Stack & Foundations | 019.1 [#169](https://github.com/Hagrid862/Thrustq/issues/169) | M | agent |
| 020 | [#77](https://github.com/Hagrid862/Thrustq/issues/77) Keyboard shortcut registry and selection model | Command menu and keyboard shortcuts | 019 [#76](https://github.com/Hagrid862/Thrustq/issues/76) | M | agent |
| 021 | [#78](https://github.com/Hagrid862/Thrustq/issues/78) Resend account, sender domain and API key | Authentication and workspace invitations | none | S | Nikodem |
| 022 | [#79](https://github.com/Hagrid862/Thrustq/issues/79) Mail module: Resend transport, local transport, sign-in email | Authentication and workspace invitations | 003 [#60](https://github.com/Hagrid862/Thrustq/issues/60) | S | agent |
| 023 | [#80](https://github.com/Hagrid862/Thrustq/issues/80) Sign-in request: email, link token, code, rate limits **(umbrella: 023.1 to 023.2)** | Authentication and workspace invitations | 022 [#79](https://github.com/Hagrid862/Thrustq/issues/79), 005 [#62](https://github.com/Hagrid862/Thrustq/issues/62) | M | sub-issues |
| 023.1 | [#171](https://github.com/Hagrid862/Thrustq/issues/171) Sign-in request endpoint: link token, code, eligibility, email | Authentication and workspace invitations | 022 [#79](https://github.com/Hagrid862/Thrustq/issues/79), 005 [#62](https://github.com/Hagrid862/Thrustq/issues/62) | M | agent |
| 023.2 | [#172](https://github.com/Hagrid862/Thrustq/issues/172) Sign-in rate limits per email and per IP | Authentication and workspace invitations | 023.1 [#171](https://github.com/Hagrid862/Thrustq/issues/171) | S | agent |
| 024 | [#81](https://github.com/Hagrid862/Thrustq/issues/81) Sign-in confirmation and sessions | Authentication and workspace invitations | 023 [#80](https://github.com/Hagrid862/Thrustq/issues/80) | M | agent |
| 025 | [#82](https://github.com/Hagrid862/Thrustq/issues/82) Session guard, Origin check, current user and sign-out endpoints | Authentication and workspace invitations | 024 [#81](https://github.com/Hagrid862/Thrustq/issues/81) | S | agent |
| 026 | [#83](https://github.com/Hagrid862/Thrustq/issues/83) Sign-in screens **(umbrella: 026.1 to 026.2)** | Authentication and workspace invitations | 025 [#82](https://github.com/Hagrid862/Thrustq/issues/82), 013 [#70](https://github.com/Hagrid862/Thrustq/issues/70), 019 [#76](https://github.com/Hagrid862/Thrustq/issues/76) | M | sub-issues |
| 026.1 | [#173](https://github.com/Hagrid862/Thrustq/issues/173) Auth split layout, sign-in email screen and invite-only state | Authentication and workspace invitations | 025 [#82](https://github.com/Hagrid862/Thrustq/issues/82), 013 [#70](https://github.com/Hagrid862/Thrustq/issues/70), 019 [#76](https://github.com/Hagrid862/Thrustq/issues/76) | M | agent |
| 026.2 | [#174](https://github.com/Hagrid862/Thrustq/issues/174) Check your email, code entry, expired states and the magic-link page | Authentication and workspace invitations | 026.1 [#173](https://github.com/Hagrid862/Thrustq/issues/173) | M | agent |
| 027 | [#84](https://github.com/Hagrid862/Thrustq/issues/84) Sign out and local data removal | Authentication and workspace invitations | 026 [#83](https://github.com/Hagrid862/Thrustq/issues/83), 018 [#75](https://github.com/Hagrid862/Thrustq/issues/75) | S | agent |
| 028 | [#85](https://github.com/Hagrid862/Thrustq/issues/85) Workspace API: create, rename, first team and Triage project | Teams, projects, and cycles | 025 [#82](https://github.com/Hagrid862/Thrustq/issues/82), 009 [#66](https://github.com/Hagrid862/Thrustq/issues/66) | M | agent |
| 029 | [#86](https://github.com/Hagrid862/Thrustq/issues/86) First run: name the workspace and land in the app | Teams, projects, and cycles | 028 [#85](https://github.com/Hagrid862/Thrustq/issues/85), 026 [#83](https://github.com/Hagrid862/Thrustq/issues/83) | S | agent |
| 030 | [#87](https://github.com/Hagrid862/Thrustq/issues/87) Teams API: create, rename, members | Teams, projects, and cycles | 028 [#85](https://github.com/Hagrid862/Thrustq/issues/85), 010 [#67](https://github.com/Hagrid862/Thrustq/issues/67) | M | agent |
| 031 | [#88](https://github.com/Hagrid862/Thrustq/issues/88) Projects API: create, rename, prefix | Teams, projects, and cycles | 030 [#87](https://github.com/Hagrid862/Thrustq/issues/87) | M | agent |
| 032 | [#89](https://github.com/Hagrid862/Thrustq/issues/89) Project access: private members, make private, make public **(umbrella: 032.1 to 032.2)** | Teams, projects, and cycles | 031 [#88](https://github.com/Hagrid862/Thrustq/issues/88) | M | sub-issues |
| 032.1 | [#175](https://github.com/Hagrid862/Thrustq/issues/175) Private project members: add and remove | Teams, projects, and cycles | 031 [#88](https://github.com/Hagrid862/Thrustq/issues/88) | M | agent |
| 032.2 | [#176](https://github.com/Hagrid862/Thrustq/issues/176) Make private, make public and the impact dry-run | Teams, projects, and cycles | 032.1 [#175](https://github.com/Hagrid862/Thrustq/issues/175) | M | agent |
| 033 | [#90](https://github.com/Hagrid862/Thrustq/issues/90) Organization data in sync and the local copy **(umbrella: 033.1 to 033.2)** | Teams, projects, and cycles | 032 [#89](https://github.com/Hagrid862/Thrustq/issues/89), 018 [#75](https://github.com/Hagrid862/Thrustq/issues/75) | M | sub-issues |
| 033.1 | [#177](https://github.com/Hagrid862/Thrustq/issues/177) Organization rows in pull: team and workspace scopes, user directory | Teams, projects, and cycles | 032 [#89](https://github.com/Hagrid862/Thrustq/issues/89), 010 [#67](https://github.com/Hagrid862/Thrustq/issues/67) | M | agent |
| 033.2 | [#178](https://github.com/Hagrid862/Thrustq/issues/178) Organization data in the local copy and selectors | Teams, projects, and cycles | 033.1 [#177](https://github.com/Hagrid862/Thrustq/issues/177), 018 [#75](https://github.com/Hagrid862/Thrustq/issues/75) | M | agent |
| 034 | [#91](https://github.com/Hagrid862/Thrustq/issues/91) Sidebar: My issues, teams, projects, workspace menu | Teams, projects, and cycles | 033 [#90](https://github.com/Hagrid862/Thrustq/issues/90), 019 [#76](https://github.com/Hagrid862/Thrustq/issues/76) | M | agent |
| 035 | [#92](https://github.com/Hagrid862/Thrustq/issues/92) Create team and team settings **(umbrella: 035.1 to 035.2)** | Teams, projects, and cycles | 034 [#91](https://github.com/Hagrid862/Thrustq/issues/91) | M | sub-issues |
| 035.1 | [#179](https://github.com/Hagrid862/Thrustq/issues/179) Create team dialog | Teams, projects, and cycles | 034 [#91](https://github.com/Hagrid862/Thrustq/issues/91), 030 [#87](https://github.com/Hagrid862/Thrustq/issues/87) | S | agent |
| 035.2 | [#180](https://github.com/Hagrid862/Thrustq/issues/180) Team settings page: rename and members | Teams, projects, and cycles | 035.1 [#179](https://github.com/Hagrid862/Thrustq/issues/179) | M | agent |
| 036 | [#93](https://github.com/Hagrid862/Thrustq/issues/93) Create project and project settings **(umbrella: 036.1 to 036.2)** | Teams, projects, and cycles | 035 [#92](https://github.com/Hagrid862/Thrustq/issues/92) | M | sub-issues |
| 036.1 | [#181](https://github.com/Hagrid862/Thrustq/issues/181) Create project dialog | Teams, projects, and cycles | 035 [#92](https://github.com/Hagrid862/Thrustq/issues/92), 031 [#88](https://github.com/Hagrid862/Thrustq/issues/88) | S | agent |
| 036.2 | [#182](https://github.com/Hagrid862/Thrustq/issues/182) Project settings page: rename, access and members | Teams, projects, and cycles | 036.1 [#181](https://github.com/Hagrid862/Thrustq/issues/181), 032 [#89](https://github.com/Hagrid862/Thrustq/issues/89) | M | agent |
| 037 | [#94](https://github.com/Hagrid862/Thrustq/issues/94) Workspace members API: roles and removal | Teams, projects, and cycles | 032 [#89](https://github.com/Hagrid862/Thrustq/issues/89) | M | agent |
| 038 | [#95](https://github.com/Hagrid862/Thrustq/issues/95) Workspace members page | Teams, projects, and cycles | 037 [#94](https://github.com/Hagrid862/Thrustq/issues/94), 034 [#91](https://github.com/Hagrid862/Thrustq/issues/91) | M | agent |
| 038a | [#224](https://github.com/Hagrid862/Thrustq/issues/224) Workspace settings: rename the workspace _(added by the review)_ | Teams, projects, and cycles | 028 [#85](https://github.com/Hagrid862/Thrustq/issues/85), 034 [#91](https://github.com/Hagrid862/Thrustq/issues/91) | S | agent |
| 039 | [#96](https://github.com/Hagrid862/Thrustq/issues/96) Invitations API: create, list, revoke, queued email **(umbrella: 039.1 to 039.2)** | Authentication and workspace invitations | 032 [#89](https://github.com/Hagrid862/Thrustq/issues/89), 022 [#79](https://github.com/Hagrid862/Thrustq/issues/79) | M | sub-issues |
| 039.1 | [#183](https://github.com/Hagrid862/Thrustq/issues/183) Background jobs: pg-boss, worker and the cleanup schedule | Authentication and workspace invitations | 004 [#61](https://github.com/Hagrid862/Thrustq/issues/61), 024 [#81](https://github.com/Hagrid862/Thrustq/issues/81) | M | agent |
| 039.2 | [#184](https://github.com/Hagrid862/Thrustq/issues/184) Invitations: table, create, list, revoke and the queued email | Authentication and workspace invitations | 039.1 [#183](https://github.com/Hagrid862/Thrustq/issues/183), 032 [#89](https://github.com/Hagrid862/Thrustq/issues/89), 022 [#79](https://github.com/Hagrid862/Thrustq/issues/79) | M | agent |
| 040 | [#97](https://github.com/Hagrid862/Thrustq/issues/97) Accept invitation API | Authentication and workspace invitations | 039 [#96](https://github.com/Hagrid862/Thrustq/issues/96), 024 [#81](https://github.com/Hagrid862/Thrustq/issues/81) | M | agent |
| 041 | [#98](https://github.com/Hagrid862/Thrustq/issues/98) Invite people dialog and pending invitations | Authentication and workspace invitations | 039 [#96](https://github.com/Hagrid862/Thrustq/issues/96), 038 [#95](https://github.com/Hagrid862/Thrustq/issues/95) | M | agent |
| 042 | [#99](https://github.com/Hagrid862/Thrustq/issues/99) Accept invitation screens | Authentication and workspace invitations | 040 [#97](https://github.com/Hagrid862/Thrustq/issues/97), 026 [#83](https://github.com/Hagrid862/Thrustq/issues/83) | M | agent |
| 043 | [#100](https://github.com/Hagrid862/Thrustq/issues/100) Issue creation: mutation, numbering, Activity recording | Issues | 028 [#85](https://github.com/Hagrid862/Thrustq/issues/85), 033 [#90](https://github.com/Hagrid862/Thrustq/issues/90) | M | agent |
| 044 | [#101](https://github.com/Hagrid862/Thrustq/issues/101) Issue field mutations: title, description, status, priority, assignee, due date | Issues | 043 [#100](https://github.com/Hagrid862/Thrustq/issues/100) | M | agent |
| 045 | [#102](https://github.com/Hagrid862/Thrustq/issues/102) Labels: workspace list, create, add and remove on issues | Issues | 043 [#100](https://github.com/Hagrid862/Thrustq/issues/100) | S | agent |
| 046 | [#103](https://github.com/Hagrid862/Thrustq/issues/103) Issue pickers: status, priority, assignee, labels, project | Issues | 013 [#70](https://github.com/Hagrid862/Thrustq/issues/70), 033 [#90](https://github.com/Hagrid862/Thrustq/issues/90), 045 [#102](https://github.com/Hagrid862/Thrustq/issues/102) | M | agent |
| 047 | [#104](https://github.com/Hagrid862/Thrustq/issues/104) Markdown renderer and editor **(umbrella: 047.1 to 047.2)** | Issues | 013 [#70](https://github.com/Hagrid862/Thrustq/issues/70) | M | sub-issues |
| 047.1 | [#185](https://github.com/Hagrid862/Thrustq/issues/185) Safe Markdown renderer | Issues | 011 [#68](https://github.com/Hagrid862/Thrustq/issues/68) | M | agent |
| 047.2 | [#186](https://github.com/Hagrid862/Thrustq/issues/186) Multi-line Markdown editor | Issues | 047.1 [#185](https://github.com/Hagrid862/Thrustq/issues/185), 013 [#70](https://github.com/Hagrid862/Thrustq/issues/70) | M | agent |
| 048 | [#105](https://github.com/Hagrid862/Thrustq/issues/105) Create issue dialog: quick and expanded | Issues | 046 [#103](https://github.com/Hagrid862/Thrustq/issues/103), 047 [#104](https://github.com/Hagrid862/Thrustq/issues/104), 043 [#100](https://github.com/Hagrid862/Thrustq/issues/100), 018 [#75](https://github.com/Hagrid862/Thrustq/issues/75) | M | agent |
| 049 | [#106](https://github.com/Hagrid862/Thrustq/issues/106) Issue view: header, title, properties **(umbrella: 049.1 to 049.2)** | Issues | 046 [#103](https://github.com/Hagrid862/Thrustq/issues/103), 047 [#104](https://github.com/Hagrid862/Thrustq/issues/104), 044 [#101](https://github.com/Hagrid862/Thrustq/issues/101), 019 [#76](https://github.com/Hagrid862/Thrustq/issues/76) | L | sub-issues |
| 049.1 | [#187](https://github.com/Hagrid862/Thrustq/issues/187) Issue page: route, header, title, description display, Not found | Issues | 047 [#104](https://github.com/Hagrid862/Thrustq/issues/104), 044 [#101](https://github.com/Hagrid862/Thrustq/issues/101), 019 [#76](https://github.com/Hagrid862/Thrustq/issues/76) | M | agent |
| 049.2 | [#188](https://github.com/Hagrid862/Thrustq/issues/188) Issue properties: pickers, shortcuts and the layout below 1024 px | Issues | 049.1 [#187](https://github.com/Hagrid862/Thrustq/issues/187), 046 [#103](https://github.com/Hagrid862/Thrustq/issues/103) | M | agent |
| 050 | [#107](https://github.com/Hagrid862/Thrustq/issues/107) Description autosave and conflict draft | Issues | 049 [#106](https://github.com/Hagrid862/Thrustq/issues/106) | M | agent |
| 051 | [#108](https://github.com/Hagrid862/Thrustq/issues/108) Issue list: grouped by status **(umbrella: 051.1 to 051.2)** | List and board views | 044 [#101](https://github.com/Hagrid862/Thrustq/issues/101), 048 [#105](https://github.com/Hagrid862/Thrustq/issues/105), 034 [#91](https://github.com/Hagrid862/Thrustq/issues/91) | L | sub-issues |
| 051.1 | [#189](https://github.com/Hagrid862/Thrustq/issues/189) Project view header and list states | List and board views | 044 [#101](https://github.com/Hagrid862/Thrustq/issues/101), 048 [#105](https://github.com/Hagrid862/Thrustq/issues/105), 034 [#91](https://github.com/Hagrid862/Thrustq/issues/91) | M | agent |
| 051.2 | [#190](https://github.com/Hagrid862/Thrustq/issues/190) Issue rows grouped by status, virtualized | List and board views | 051.1 [#189](https://github.com/Hagrid862/Thrustq/issues/189) | M | agent |
| 052 | [#109](https://github.com/Hagrid862/Thrustq/issues/109) List: keyboard selection and inline editing | List and board views | 051 [#108](https://github.com/Hagrid862/Thrustq/issues/108), 020 [#77](https://github.com/Hagrid862/Thrustq/issues/77) | M | agent |
| 053 | [#110](https://github.com/Hagrid862/Thrustq/issues/110) My issues and the team list | List and board views | 052 [#109](https://github.com/Hagrid862/Thrustq/issues/109) | M | agent |
| 054 | [#111](https://github.com/Hagrid862/Thrustq/issues/111) Board: status columns and cards | List and board views | 051 [#108](https://github.com/Hagrid862/Thrustq/issues/108) | M | agent |
| 055 | [#112](https://github.com/Hagrid862/Thrustq/issues/112) Board: drag and drop, arrow keys, inline pickers **(umbrella: 055.1 to 055.2)** | List and board views | 054 [#111](https://github.com/Hagrid862/Thrustq/issues/111), 052 [#109](https://github.com/Hagrid862/Thrustq/issues/109) | M | sub-issues |
| 055.1 | [#191](https://github.com/Hagrid862/Thrustq/issues/191) Board keyboard: arrow selection, Enter and inline pickers | List and board views | 054 [#111](https://github.com/Hagrid862/Thrustq/issues/111), 052 [#109](https://github.com/Hagrid862/Thrustq/issues/109) | M | agent |
| 055.2 | [#192](https://github.com/Hagrid862/Thrustq/issues/192) Board drag and drop | List and board views | 054 [#111](https://github.com/Hagrid862/Thrustq/issues/111) | M | agent |
| 056 | [#113](https://github.com/Hagrid862/Thrustq/issues/113) Move an issue to another project: new ID and alias | Issues | 044 [#101](https://github.com/Hagrid862/Thrustq/issues/101) | M | agent |
| 057 | [#114](https://github.com/Hagrid862/Thrustq/issues/114) Old ID redirects in the web app | Issues | 056 [#113](https://github.com/Hagrid862/Thrustq/issues/113), 049 [#106](https://github.com/Hagrid862/Thrustq/issues/106) | S | agent |
| 058 | [#115](https://github.com/Hagrid862/Thrustq/issues/115) Command menu: actions and jump to issue **(umbrella: 058.1 to 058.3)** | Command menu and keyboard shortcuts | 052 [#109](https://github.com/Hagrid862/Thrustq/issues/109), 049 [#106](https://github.com/Hagrid862/Thrustq/issues/106) | L | sub-issues |
| 058.1 | [#193](https://github.com/Hagrid862/Thrustq/issues/193) Command menu shell: ⌘K, results list, nested steps, navigation | Command menu and keyboard shortcuts | 052 [#109](https://github.com/Hagrid862/Thrustq/issues/109), 049 [#106](https://github.com/Hagrid862/Thrustq/issues/106) | M | agent |
| 058.2 | [#194](https://github.com/Hagrid862/Thrustq/issues/194) Command menu: issue actions for the current context | Command menu and keyboard shortcuts | 058.1 [#193](https://github.com/Hagrid862/Thrustq/issues/193) | M | agent |
| 058.3 | [#195](https://github.com/Hagrid862/Thrustq/issues/195) Command menu: jump to an issue by title or ID | Command menu and keyboard shortcuts | 058.1 [#193](https://github.com/Hagrid862/Thrustq/issues/193) | S | agent |
| 059 | [#116](https://github.com/Hagrid862/Thrustq/issues/116) Move to project: command menu step and confirmation | Command menu and keyboard shortcuts | 058 [#115](https://github.com/Hagrid862/Thrustq/issues/115), 056 [#113](https://github.com/Hagrid862/Thrustq/issues/113), 057 [#114](https://github.com/Hagrid862/Thrustq/issues/114) | S | agent |
| 060 | [#117](https://github.com/Hagrid862/Thrustq/issues/117) Quick create with `C` | Command menu and keyboard shortcuts | 048 [#105](https://github.com/Hagrid862/Thrustq/issues/105), 020 [#77](https://github.com/Hagrid862/Thrustq/issues/77) | S | agent |
| 061 | [#118](https://github.com/Hagrid862/Thrustq/issues/118) Search by title and ID | Command menu and keyboard shortcuts | 058 [#115](https://github.com/Hagrid862/Thrustq/issues/115), 057 [#114](https://github.com/Hagrid862/Thrustq/issues/114) | M | agent |
| 062 | [#119](https://github.com/Hagrid862/Thrustq/issues/119) Comment mutations | Comments, activity, and notifications | 044 [#101](https://github.com/Hagrid862/Thrustq/issues/101) | S | agent |
| 063 | [#120](https://github.com/Hagrid862/Thrustq/issues/120) Comments in the issue view | Comments, activity, and notifications | 062 [#119](https://github.com/Hagrid862/Thrustq/issues/119), 049 [#106](https://github.com/Hagrid862/Thrustq/issues/106) | M | agent |
| 064 | [#121](https://github.com/Hagrid862/Thrustq/issues/121) New assignment marker **(umbrella: 064.1 to 064.2)** | Comments, activity, and notifications | 053 [#110](https://github.com/Hagrid862/Thrustq/issues/110) | M | sub-issues |
| 064.1 | [#196](https://github.com/Hagrid862/Thrustq/issues/196) Assignment marker: server rule, user scope and mark as seen | Comments, activity, and notifications | 044 [#101](https://github.com/Hagrid862/Thrustq/issues/101), 010 [#67](https://github.com/Hagrid862/Thrustq/issues/67) | M | agent |
| 064.2 | [#197](https://github.com/Hagrid862/Thrustq/issues/197) Assignment marker: dot in My issues and the sidebar count | Comments, activity, and notifications | 064.1 [#196](https://github.com/Hagrid862/Thrustq/issues/196), 053 [#110](https://github.com/Hagrid862/Thrustq/issues/110) | M | agent |
| 065 | [#122](https://github.com/Hagrid862/Thrustq/issues/122) Filters panel: status, priority, label, assignee, project **(umbrella: 065.1 to 065.2)** | Saved views and advanced filters | 053 [#110](https://github.com/Hagrid862/Thrustq/issues/110), 054 [#111](https://github.com/Hagrid862/Thrustq/issues/111) | L | sub-issues |
| 065.1 | [#198](https://github.com/Hagrid862/Thrustq/issues/198) Filter model: state, URL, predicate, filter bar chips, no results | Saved views and advanced filters | 053 [#110](https://github.com/Hagrid862/Thrustq/issues/110), 054 [#111](https://github.com/Hagrid862/Thrustq/issues/111) | M | agent |
| 065.2 | [#199](https://github.com/Hagrid862/Thrustq/issues/199) Filters panel: five collapsible sections | Saved views and advanced filters | 065.1 [#198](https://github.com/Hagrid862/Thrustq/issues/198) | M | agent |
| 066 | [#123](https://github.com/Hagrid862/Thrustq/issues/123) Complete the default shortcuts and check the README table | Command menu and keyboard shortcuts | 055 [#112](https://github.com/Hagrid862/Thrustq/issues/112), 060 [#117](https://github.com/Hagrid862/Thrustq/issues/117), 061 [#118](https://github.com/Hagrid862/Thrustq/issues/118), 063 [#120](https://github.com/Hagrid862/Thrustq/issues/120) | S | agent |
| 067 | [#124](https://github.com/Hagrid862/Thrustq/issues/124) Offline and sync states in the UI **(umbrella: 067.1 to 067.2)** | MVP | 018 [#75](https://github.com/Hagrid862/Thrustq/issues/75), 063 [#120](https://github.com/Hagrid862/Thrustq/issues/120), 059 [#116](https://github.com/Hagrid862/Thrustq/issues/116) | M | sub-issues |
| 067.1 | [#200](https://github.com/Hagrid862/Thrustq/issues/200) Offline and syncing indicator in the shell | MVP | 018 [#75](https://github.com/Hagrid862/Thrustq/issues/75), 019 [#76](https://github.com/Hagrid862/Thrustq/issues/76) | S | agent |
| 067.2 | [#201](https://github.com/Hagrid862/Thrustq/issues/201) Online-only actions, rejected and purged change notices, offline table tests | MVP | 067.1 [#200](https://github.com/Hagrid862/Thrustq/issues/200), 063 [#120](https://github.com/Hagrid862/Thrustq/issues/120), 059 [#116](https://github.com/Hagrid862/Thrustq/issues/116) | M | agent |
| 068 | [#125](https://github.com/Hagrid862/Thrustq/issues/125) Activity on the issue _(Should)_ | Comments, activity, and notifications | 063 [#120](https://github.com/Hagrid862/Thrustq/issues/120), 056 [#113](https://github.com/Hagrid862/Thrustq/issues/113) | M | agent |
| 069 | [#126](https://github.com/Hagrid862/Thrustq/issues/126) Sub-issues _(Should)_ **(umbrella: 069.1 to 069.2)** | Issues | 049 [#106](https://github.com/Hagrid862/Thrustq/issues/106), 048 [#105](https://github.com/Hagrid862/Thrustq/issues/105) | M | sub-issues |
| 069.1 | [#202](https://github.com/Hagrid862/Thrustq/issues/202) Sub-issues: `issue.set_parent` mutation | Issues | 044 [#101](https://github.com/Hagrid862/Thrustq/issues/101) | S | agent |
| 069.2 | [#203](https://github.com/Hagrid862/Thrustq/issues/203) Sub-issues block in the issue view | Issues | 069.1 [#202](https://github.com/Hagrid862/Thrustq/issues/202), 049 [#106](https://github.com/Hagrid862/Thrustq/issues/106), 048 [#105](https://github.com/Hagrid862/Thrustq/issues/105) | M | agent |
| 070 | [#127](https://github.com/Hagrid862/Thrustq/issues/127) Copy issue ID, link and prompt _(Should)_ | Issues | 049 [#106](https://github.com/Hagrid862/Thrustq/issues/106), 058 [#115](https://github.com/Hagrid862/Thrustq/issues/115) | M | agent |
| 071 | [#128](https://github.com/Hagrid862/Thrustq/issues/128) Saved views: storage and sync _(Should)_ | Saved views and advanced filters | 010 [#67](https://github.com/Hagrid862/Thrustq/issues/67), 065 [#122](https://github.com/Hagrid862/Thrustq/issues/122) | S | agent |
| 072 | [#129](https://github.com/Hagrid862/Thrustq/issues/129) Saved views: save, open, update, delete _(Should)_ | Saved views and advanced filters | 071 [#128](https://github.com/Hagrid862/Thrustq/issues/128) | M | agent |
| 073 | [#130](https://github.com/Hagrid862/Thrustq/issues/130) Archive a project and show project progress _(Should)_ **(umbrella: 073.1 to 073.2)** | Teams, projects, and cycles | 036 [#93](https://github.com/Hagrid862/Thrustq/issues/93), 051 [#108](https://github.com/Hagrid862/Thrustq/issues/108) | M | sub-issues |
| 073.1 | [#204](https://github.com/Hagrid862/Thrustq/issues/204) Archive a project | Teams, projects, and cycles | 036 [#93](https://github.com/Hagrid862/Thrustq/issues/93), 051 [#108](https://github.com/Hagrid862/Thrustq/issues/108) | M | agent |
| 073.2 | [#205](https://github.com/Hagrid862/Thrustq/issues/205) Project progress: done out of total | Teams, projects, and cycles | 051 [#108](https://github.com/Hagrid862/Thrustq/issues/108) | S | agent |
| 074 | [#131](https://github.com/Hagrid862/Thrustq/issues/131) Full-text search in descriptions and comments _(Should)_ | Command menu and keyboard shortcuts | 061 [#118](https://github.com/Hagrid862/Thrustq/issues/118), 063 [#120](https://github.com/Hagrid862/Thrustq/issues/120) | S | agent |
| 075 | [#132](https://github.com/Hagrid862/Thrustq/issues/132) Narrow screens and phone web _(Should)_ **(umbrella: 075.1 to 075.2)** | List and board views | 053 [#110](https://github.com/Hagrid862/Thrustq/issues/110), 049 [#106](https://github.com/Hagrid862/Thrustq/issues/106), 065 [#122](https://github.com/Hagrid862/Thrustq/issues/122), 063 [#120](https://github.com/Hagrid862/Thrustq/issues/120) | M | sub-issues |
| 075.1 | [#206](https://github.com/Hagrid862/Thrustq/issues/206) Phone web: list, navigation drawer and filters drawer | List and board views | 053 [#110](https://github.com/Hagrid862/Thrustq/issues/110), 065 [#122](https://github.com/Hagrid862/Thrustq/issues/122) | M | agent |
| 075.2 | [#207](https://github.com/Hagrid862/Thrustq/issues/207) Phone web: issue view, bottom-sheet pickers and light edits | List and board views | 075.1 [#206](https://github.com/Hagrid862/Thrustq/issues/206), 049 [#106](https://github.com/Hagrid862/Thrustq/issues/106), 063 [#120](https://github.com/Hagrid862/Thrustq/issues/120) | M | agent |
| 076 | [#133](https://github.com/Hagrid862/Thrustq/issues/133) Export workspace data _(Should)_ | MVP | 062 [#119](https://github.com/Hagrid862/Thrustq/issues/119), 038 [#95](https://github.com/Hagrid862/Thrustq/issues/95), 082.1 [#219](https://github.com/Hagrid862/Thrustq/issues/219) | M | agent |
| 077 | [#134](https://github.com/Hagrid862/Thrustq/issues/134) Sync hardening: property-based and fault-injection tests **(umbrella: 077.1 to 077.3)** | MVP | 056 [#113](https://github.com/Hagrid862/Thrustq/issues/113), 062 [#119](https://github.com/Hagrid862/Thrustq/issues/119), 037 [#94](https://github.com/Hagrid862/Thrustq/issues/94), 064 [#121](https://github.com/Hagrid862/Thrustq/issues/121) | L | sub-issues |
| 077.1 | [#208](https://github.com/Hagrid862/Thrustq/issues/208) Property-based sync tests on the API | MVP | 056 [#113](https://github.com/Hagrid862/Thrustq/issues/113), 062 [#119](https://github.com/Hagrid862/Thrustq/issues/119), 037 [#94](https://github.com/Hagrid862/Thrustq/issues/94), 064 [#121](https://github.com/Hagrid862/Thrustq/issues/121) | M | agent |
| 077.2 | [#209](https://github.com/Hagrid862/Thrustq/issues/209) Client fault-injection tests | MVP | 018 [#75](https://github.com/Hagrid862/Thrustq/issues/75), 062 [#119](https://github.com/Hagrid862/Thrustq/issues/119) | M | agent |
| 077.3 | [#210](https://github.com/Hagrid862/Thrustq/issues/210) Test vectors for every MVP mutation | MVP | 056 [#113](https://github.com/Hagrid862/Thrustq/issues/113), 062 [#119](https://github.com/Hagrid862/Thrustq/issues/119), 064 [#121](https://github.com/Hagrid862/Thrustq/issues/121), 045 [#102](https://github.com/Hagrid862/Thrustq/issues/102) | M | agent |
| 078 | [#135](https://github.com/Hagrid862/Thrustq/issues/135) Access leak test suite over every read path **(umbrella: 078.1 to 078.2)** | MVP | 061 [#118](https://github.com/Hagrid862/Thrustq/issues/118), 070 [#127](https://github.com/Hagrid862/Thrustq/issues/127), 068 [#125](https://github.com/Hagrid862/Thrustq/issues/125), 071 [#128](https://github.com/Hagrid862/Thrustq/issues/128), 040 [#97](https://github.com/Hagrid862/Thrustq/issues/97) | M | sub-issues |
| 078.1 | [#211](https://github.com/Hagrid862/Thrustq/issues/211) Leak suite: server read paths and owner actions | MVP | 056 [#113](https://github.com/Hagrid862/Thrustq/issues/113), 062 [#119](https://github.com/Hagrid862/Thrustq/issues/119), 040 [#97](https://github.com/Hagrid862/Thrustq/issues/97), 037 [#94](https://github.com/Hagrid862/Thrustq/issues/94), 071 [#128](https://github.com/Hagrid862/Thrustq/issues/128) | M | agent |
| 078.2 | [#212](https://github.com/Hagrid862/Thrustq/issues/212) Leak suite: client read paths | MVP | 078.1 [#211](https://github.com/Hagrid862/Thrustq/issues/211), 061 [#118](https://github.com/Hagrid862/Thrustq/issues/118), 053 [#110](https://github.com/Hagrid862/Thrustq/issues/110), 054 [#111](https://github.com/Hagrid862/Thrustq/issues/111), 070 [#127](https://github.com/Hagrid862/Thrustq/issues/127), 068 [#125](https://github.com/Hagrid862/Thrustq/issues/125) | M | agent |
| 079 | [#136](https://github.com/Hagrid862/Thrustq/issues/136) End-to-end tests: setup, sign-in and onboarding flows **(umbrella: 079.1 to 079.2)** | MVP | 042 [#99](https://github.com/Hagrid862/Thrustq/issues/99), 029 [#86](https://github.com/Hagrid862/Thrustq/issues/86), 036 [#93](https://github.com/Hagrid862/Thrustq/issues/93) | M | sub-issues |
| 079.1 | [#213](https://github.com/Hagrid862/Thrustq/issues/213) Playwright harness on the production images and the first-run flow | MVP | 029 [#86](https://github.com/Hagrid862/Thrustq/issues/86) | M | agent |
| 079.2 | [#214](https://github.com/Hagrid862/Thrustq/issues/214) End-to-end: team, project and invitation flows | MVP | 079.1 [#213](https://github.com/Hagrid862/Thrustq/issues/213), 042 [#99](https://github.com/Hagrid862/Thrustq/issues/99), 036 [#93](https://github.com/Hagrid862/Thrustq/issues/93), 041 [#98](https://github.com/Hagrid862/Thrustq/issues/98) | M | agent |
| 080 | [#137](https://github.com/Hagrid862/Thrustq/issues/137) End-to-end tests: the issue loop, access loss and offline **(umbrella: 080.1 to 080.2)** | MVP | 079 [#136](https://github.com/Hagrid862/Thrustq/issues/136), 067 [#124](https://github.com/Hagrid862/Thrustq/issues/124), 066 [#123](https://github.com/Hagrid862/Thrustq/issues/123), 065 [#122](https://github.com/Hagrid862/Thrustq/issues/122) | M | sub-issues |
| 080.1 | [#215](https://github.com/Hagrid862/Thrustq/issues/215) End-to-end: the two-person issue loop, keyboard only | MVP | 079 [#136](https://github.com/Hagrid862/Thrustq/issues/136), 066 [#123](https://github.com/Hagrid862/Thrustq/issues/123), 065 [#122](https://github.com/Hagrid862/Thrustq/issues/122) | M | agent |
| 080.2 | [#216](https://github.com/Hagrid862/Thrustq/issues/216) End-to-end: access loss, refresh, closed tab and connection drop | MVP | 080.1 [#215](https://github.com/Hagrid862/Thrustq/issues/215), 067 [#124](https://github.com/Hagrid862/Thrustq/issues/124) | M | agent |
| 081 | [#138](https://github.com/Hagrid862/Thrustq/issues/138) Accessibility pass **(umbrella: 081.1 to 081.2)** | MVP | 080 [#137](https://github.com/Hagrid862/Thrustq/issues/137), 075 [#132](https://github.com/Hagrid862/Thrustq/issues/132) | M | sub-issues |
| 081.1 | [#217](https://github.com/Hagrid862/Thrustq/issues/217) Automated axe checks in the end-to-end tests | MVP | 080 [#137](https://github.com/Hagrid862/Thrustq/issues/137) | M | agent |
| 081.2 | [#218](https://github.com/Hagrid862/Thrustq/issues/218) Manual accessibility checklist over every screen | MVP | 081.1 [#217](https://github.com/Hagrid862/Thrustq/issues/217), 075 [#132](https://github.com/Hagrid862/Thrustq/issues/132) | M | agent |
| 082 | [#139](https://github.com/Hagrid862/Thrustq/issues/139) Performance budget with 1,000 issues **(umbrella: 082.1 to 082.3)** | MVP | 080 [#137](https://github.com/Hagrid862/Thrustq/issues/137) | M | sub-issues |
| 082.1 | [#219](https://github.com/Hagrid862/Thrustq/issues/219) Seed script: 1,000 issues across several projects | MVP | 045 [#102](https://github.com/Hagrid862/Thrustq/issues/102), 062 [#119](https://github.com/Hagrid862/Thrustq/issues/119) | S | agent |
| 082.2 | [#220](https://github.com/Hagrid862/Thrustq/issues/220) Measure the performance success criteria | MVP | 082.1 [#219](https://github.com/Hagrid862/Thrustq/issues/219), 080 [#137](https://github.com/Hagrid862/Thrustq/issues/137) | M | agent |
| 082.3 | [#221](https://github.com/Hagrid862/Thrustq/issues/221) JavaScript bundle size budget in CI | MVP | 019 [#76](https://github.com/Hagrid862/Thrustq/issues/76) | S | agent |
| 083 | [#140](https://github.com/Hagrid862/Thrustq/issues/140) Security review before release **(umbrella: 083.1 to 083.2)** | MVP | 078 [#135](https://github.com/Hagrid862/Thrustq/issues/135), 041 [#98](https://github.com/Hagrid862/Thrustq/issues/98) | M | sub-issues |
| 083.1 | [#222](https://github.com/Hagrid862/Thrustq/issues/222) Security headers, CSP and cookie flags | MVP | 026 [#83](https://github.com/Hagrid862/Thrustq/issues/83), 047 [#104](https://github.com/Hagrid862/Thrustq/issues/104) | M | agent |
| 083.2 | [#223](https://github.com/Hagrid862/Thrustq/issues/223) Security review and dependency audit | MVP | 083.1 [#222](https://github.com/Hagrid862/Thrustq/issues/222), 078 [#135](https://github.com/Hagrid862/Thrustq/issues/135), 041 [#98](https://github.com/Hagrid862/Thrustq/issues/98) | M | agent |
| 084 | [#141](https://github.com/Hagrid862/Thrustq/issues/141) Deploy to Railway | MVP | 001 [#58](https://github.com/Hagrid862/Thrustq/issues/58) | M | Nikodem |
| 085 | [#142](https://github.com/Hagrid862/Thrustq/issues/142) Production configuration and smoke test | MVP | 084 [#141](https://github.com/Hagrid862/Thrustq/issues/141), 021 [#78](https://github.com/Hagrid862/Thrustq/issues/78), 039 [#96](https://github.com/Hagrid862/Thrustq/issues/96), 010 [#67](https://github.com/Hagrid862/Thrustq/issues/67) | S | agent + Nikodem |
| 086 | [#143](https://github.com/Hagrid862/Thrustq/issues/143) Monitoring, logs and alerts | MVP | 085 [#142](https://github.com/Hagrid862/Thrustq/issues/142) | S | agent + Nikodem |
| 087 | [#144](https://github.com/Hagrid862/Thrustq/issues/144) Database backups and a restore drill | MVP | 084 [#141](https://github.com/Hagrid862/Thrustq/issues/141) | S | agent + Nikodem |
| 088 | [#145](https://github.com/Hagrid862/Thrustq/issues/145) Release checklist and release guide | MVP | 081 [#138](https://github.com/Hagrid862/Thrustq/issues/138), 082 [#139](https://github.com/Hagrid862/Thrustq/issues/139), 083 [#140](https://github.com/Hagrid862/Thrustq/issues/140), 085 [#142](https://github.com/Hagrid862/Thrustq/issues/142), 086 [#143](https://github.com/Hagrid862/Thrustq/issues/143), 087 [#144](https://github.com/Hagrid862/Thrustq/issues/144) | S | agent |
| 089 | [#146](https://github.com/Hagrid862/Thrustq/issues/146) MVP acceptance and dogfooding | MVP | 088 [#145](https://github.com/Hagrid862/Thrustq/issues/145), 076 [#133](https://github.com/Hagrid862/Thrustq/issues/133), 073 [#130](https://github.com/Hagrid862/Thrustq/issues/130), 069 [#126](https://github.com/Hagrid862/Thrustq/issues/126), 072 [#129](https://github.com/Hagrid862/Thrustq/issues/129), 074 [#131](https://github.com/Hagrid862/Thrustq/issues/131) | L | Nikodem |

## Dependency graph

Nodes are sequence numbers with their issue. An arrow points from a blocker to the issue it blocks. Dashed boxes are the parent issues. A dotted arrow goes from a sub-issue to its umbrella.

```mermaid
flowchart TD
  subgraph FND["#47 Build foundations"]
    s001["001 #58"]
    s002["002 #59"]
    s003["003 #60"]
    s004["004 #61"]
    s005["005 #62"]
    s006["006 #63"]
    s007["007 #64"]
    s008["008 #65"]
    s008_1["008.1 #150"]
    s008_2["008.2 #151"]
    s009["009 #66"]
    s009_1["009.1 #152"]
    s009_2["009.2 #153"]
    s009_3["009.3 #154"]
    s010["010 #67"]
    s010_1["010.1 #155"]
    s010_2["010.2 #156"]
    s010_3["010.3 #157"]
    s011["011 #68"]
    s012["012 #69"]
    s012_1["012.1 #158"]
    s012_2["012.2 #159"]
    s013["013 #70"]
    s013_1["013.1 #160"]
    s013_2["013.2 #161"]
    s014["014 #71"]
    s014_1["014.1 #162"]
    s014_2["014.2 #163"]
    s015["015 #72"]
    s016["016 #73"]
    s017["017 #74"]
    s017_1["017.1 #164"]
    s017_2["017.2 #165"]
    s018["018 #75"]
    s018_1["018.1 #166"]
    s018_2["018.2 #167"]
    s018_3["018.3 #168"]
    s019["019 #76"]
    s019_1["019.1 #169"]
    s019_2["019.2 #170"]
  end
  subgraph AUTH["#48 Authentication and workspace invitations"]
    s021["021 #78"]
    s022["022 #79"]
    s023["023 #80"]
    s023_1["023.1 #171"]
    s023_2["023.2 #172"]
    s024["024 #81"]
    s025["025 #82"]
    s026["026 #83"]
    s026_1["026.1 #173"]
    s026_2["026.2 #174"]
    s027["027 #84"]
    s039["039 #96"]
    s039_1["039.1 #183"]
    s039_2["039.2 #184"]
    s040["040 #97"]
    s041["041 #98"]
    s042["042 #99"]
  end
  subgraph ORG["#49 Teams, projects, and cycles"]
    s028["028 #85"]
    s029["029 #86"]
    s030["030 #87"]
    s031["031 #88"]
    s032["032 #89"]
    s032_1["032.1 #175"]
    s032_2["032.2 #176"]
    s033["033 #90"]
    s033_1["033.1 #177"]
    s033_2["033.2 #178"]
    s034["034 #91"]
    s035["035 #92"]
    s035_1["035.1 #179"]
    s035_2["035.2 #180"]
    s036["036 #93"]
    s036_1["036.1 #181"]
    s036_2["036.2 #182"]
    s037["037 #94"]
    s038["038 #95"]
    s038a["038a #224"]
    s073["073 #130"]
    s073_1["073.1 #204"]
    s073_2["073.2 #205"]
  end
  subgraph ISS["#50 Issues with statuses, priorities, assignees, and labels"]
    s043["043 #100"]
    s044["044 #101"]
    s045["045 #102"]
    s046["046 #103"]
    s047["047 #104"]
    s047_1["047.1 #185"]
    s047_2["047.2 #186"]
    s048["048 #105"]
    s049["049 #106"]
    s049_1["049.1 #187"]
    s049_2["049.2 #188"]
    s050["050 #107"]
    s056["056 #113"]
    s057["057 #114"]
    s069["069 #126"]
    s069_1["069.1 #202"]
    s069_2["069.2 #203"]
    s070["070 #127"]
  end
  subgraph VIEWS["#51 List and board views"]
    s051["051 #108"]
    s051_1["051.1 #189"]
    s051_2["051.2 #190"]
    s052["052 #109"]
    s053["053 #110"]
    s054["054 #111"]
    s055["055 #112"]
    s055_1["055.1 #191"]
    s055_2["055.2 #192"]
    s075["075 #132"]
    s075_1["075.1 #206"]
    s075_2["075.2 #207"]
  end
  subgraph KBD["#52 Command menu and keyboard shortcuts"]
    s020["020 #77"]
    s058["058 #115"]
    s058_1["058.1 #193"]
    s058_2["058.2 #194"]
    s058_3["058.3 #195"]
    s059["059 #116"]
    s060["060 #117"]
    s061["061 #118"]
    s066["066 #123"]
    s074["074 #131"]
  end
  subgraph COLLAB["#53 Comments, activity, and notifications"]
    s062["062 #119"]
    s063["063 #120"]
    s064["064 #121"]
    s064_1["064.1 #196"]
    s064_2["064.2 #197"]
    s068["068 #125"]
  end
  subgraph FILT["#54 Saved views and advanced filters"]
    s065["065 #122"]
    s065_1["065.1 #198"]
    s065_2["065.2 #199"]
    s071["071 #128"]
    s072["072 #129"]
  end
  subgraph REL["#55 MVP hardening and release"]
    s067["067 #124"]
    s067_1["067.1 #200"]
    s067_2["067.2 #201"]
    s076["076 #133"]
    s077["077 #134"]
    s077_1["077.1 #208"]
    s077_2["077.2 #209"]
    s077_3["077.3 #210"]
    s078["078 #135"]
    s078_1["078.1 #211"]
    s078_2["078.2 #212"]
    s079["079 #136"]
    s079_1["079.1 #213"]
    s079_2["079.2 #214"]
    s080["080 #137"]
    s080_1["080.1 #215"]
    s080_2["080.2 #216"]
    s081["081 #138"]
    s081_1["081.1 #217"]
    s081_2["081.2 #218"]
    s082["082 #139"]
    s082_1["082.1 #219"]
    s082_2["082.2 #220"]
    s082_3["082.3 #221"]
    s083["083 #140"]
    s083_1["083.1 #222"]
    s083_2["083.2 #223"]
    s084["084 #141"]
    s085["085 #142"]
    s086["086 #143"]
    s087["087 #144"]
    s088["088 #145"]
    s089["089 #146"]
  end
  s001 --> s003
  s001 --> s004
  s002 --> s005
  s004 --> s005
  s005 --> s006
  s005 --> s007
  s002 --> s008
  s001 --> s008
  s008 --> s009
  s006 --> s009
  s007 --> s009
  s003 --> s009
  s009 --> s010
  s001 --> s011
  s011 --> s012
  s012 --> s013
  s013 --> s014
  s012 --> s015
  s003 --> s016
  s008 --> s017
  s017 --> s018
  s010 --> s018
  s016 --> s018
  s015 --> s018
  s014 --> s019
  s015 --> s019
  s016 --> s019
  s019 --> s020
  s003 --> s022
  s022 --> s023
  s005 --> s023
  s023 --> s024
  s024 --> s025
  s025 --> s026
  s013 --> s026
  s019 --> s026
  s026 --> s027
  s018 --> s027
  s025 --> s028
  s009 --> s028
  s028 --> s029
  s026 --> s029
  s028 --> s030
  s030 --> s031
  s031 --> s032
  s032 --> s033
  s018 --> s033
  s033 --> s034
  s019 --> s034
  s034 --> s035
  s035 --> s036
  s032 --> s037
  s037 --> s038
  s034 --> s038
  s032 --> s039
  s022 --> s039
  s039 --> s040
  s024 --> s040
  s039 --> s041
  s038 --> s041
  s040 --> s042
  s026 --> s042
  s028 --> s043
  s033 --> s043
  s043 --> s044
  s043 --> s045
  s013 --> s046
  s033 --> s046
  s045 --> s046
  s013 --> s047
  s046 --> s048
  s047 --> s048
  s043 --> s048
  s018 --> s048
  s046 --> s049
  s047 --> s049
  s044 --> s049
  s019 --> s049
  s049 --> s050
  s044 --> s051
  s048 --> s051
  s034 --> s051
  s051 --> s052
  s020 --> s052
  s052 --> s053
  s051 --> s054
  s054 --> s055
  s052 --> s055
  s044 --> s056
  s056 --> s057
  s049 --> s057
  s052 --> s058
  s049 --> s058
  s058 --> s059
  s056 --> s059
  s057 --> s059
  s048 --> s060
  s020 --> s060
  s058 --> s061
  s057 --> s061
  s044 --> s062
  s062 --> s063
  s049 --> s063
  s053 --> s064
  s053 --> s065
  s054 --> s065
  s055 --> s066
  s060 --> s066
  s061 --> s066
  s063 --> s066
  s018 --> s067
  s063 --> s067
  s059 --> s067
  s063 --> s068
  s056 --> s068
  s049 --> s069
  s048 --> s069
  s049 --> s070
  s010 --> s071
  s065 --> s071
  s071 --> s072
  s036 --> s073
  s051 --> s073
  s061 --> s074
  s063 --> s074
  s053 --> s075
  s049 --> s075
  s065 --> s075
  s063 --> s075
  s062 --> s076
  s038 --> s076
  s056 --> s077
  s062 --> s077
  s037 --> s077
  s064 --> s077
  s061 --> s078
  s070 --> s078
  s068 --> s078
  s071 --> s078
  s040 --> s078
  s042 --> s079
  s029 --> s079
  s036 --> s079
  s079 --> s080
  s067 --> s080
  s066 --> s080
  s065 --> s080
  s080 --> s081
  s075 --> s081
  s080 --> s082
  s078 --> s083
  s041 --> s083
  s001 --> s084
  s084 --> s085
  s021 --> s085
  s039 --> s085
  s085 --> s086
  s084 --> s087
  s081 --> s088
  s082 --> s088
  s083 --> s088
  s085 --> s088
  s086 --> s088
  s087 --> s088
  s088 --> s089
  s076 --> s089
  s073 --> s089
  s069 --> s089
  s072 --> s089
  s074 --> s089
  s002 --> s008_1
  s008_1 -.-> s008
  s008_1 --> s008_2
  s001 --> s008_2
  s003 --> s008_2
  s008_2 -.-> s008
  s008 --> s009_1
  s006 --> s009_1
  s003 --> s009_1
  s009_1 -.-> s009
  s009_1 --> s009_2
  s007 --> s009_2
  s009_2 -.-> s009
  s009_2 --> s009_3
  s009_3 -.-> s009
  s009 --> s010_1
  s010_1 -.-> s010
  s010_1 --> s010_2
  s010_2 -.-> s010
  s010_2 --> s010_3
  s010_3 -.-> s010
  s011 --> s012_1
  s012_1 -.-> s012
  s011 --> s012_2
  s012_2 -.-> s012
  s012 --> s013_1
  s013_1 -.-> s013
  s013_1 --> s013_2
  s013_2 -.-> s013
  s013 --> s014_1
  s014_1 -.-> s014
  s014_1 --> s014_2
  s014_2 -.-> s014
  s008 --> s017_1
  s017_1 -.-> s017
  s017_1 --> s017_2
  s017_2 -.-> s017
  s017 --> s018_1
  s016 --> s018_1
  s009 --> s018_1
  s018_1 -.-> s018
  s018_1 --> s018_2
  s010 --> s018_2
  s018_2 -.-> s018
  s018_2 --> s018_3
  s015 --> s018_3
  s018_3 -.-> s018
  s014 --> s019_1
  s015 --> s019_1
  s016 --> s019_1
  s019_1 -.-> s019
  s019_1 --> s019_2
  s019_2 -.-> s019
  s022 --> s023_1
  s005 --> s023_1
  s023_1 -.-> s023
  s023_1 --> s023_2
  s023_2 -.-> s023
  s025 --> s026_1
  s013 --> s026_1
  s019 --> s026_1
  s026_1 -.-> s026
  s026_1 --> s026_2
  s026_2 -.-> s026
  s004 --> s039_1
  s024 --> s039_1
  s039_1 -.-> s039
  s039_1 --> s039_2
  s032 --> s039_2
  s022 --> s039_2
  s039_2 -.-> s039
  s031 --> s032_1
  s032_1 -.-> s032
  s032_1 --> s032_2
  s032_2 -.-> s032
  s032 --> s033_1
  s010 --> s033_1
  s033_1 -.-> s033
  s033_1 --> s033_2
  s018 --> s033_2
  s033_2 -.-> s033
  s034 --> s035_1
  s030 --> s035_1
  s035_1 -.-> s035
  s035_1 --> s035_2
  s035_2 -.-> s035
  s035 --> s036_1
  s031 --> s036_1
  s036_1 -.-> s036
  s036_1 --> s036_2
  s032 --> s036_2
  s036_2 -.-> s036
  s028 --> s038a
  s034 --> s038a
  s036 --> s073_1
  s051 --> s073_1
  s073_1 -.-> s073
  s051 --> s073_2
  s073_2 -.-> s073
  s011 --> s047_1
  s047_1 -.-> s047
  s047_1 --> s047_2
  s013 --> s047_2
  s047_2 -.-> s047
  s047 --> s049_1
  s044 --> s049_1
  s019 --> s049_1
  s049_1 -.-> s049
  s049_1 --> s049_2
  s046 --> s049_2
  s049_2 -.-> s049
  s044 --> s069_1
  s069_1 -.-> s069
  s069_1 --> s069_2
  s049 --> s069_2
  s048 --> s069_2
  s069_2 -.-> s069
  s044 --> s051_1
  s048 --> s051_1
  s034 --> s051_1
  s051_1 -.-> s051
  s051_1 --> s051_2
  s051_2 -.-> s051
  s054 --> s055_1
  s052 --> s055_1
  s055_1 -.-> s055
  s054 --> s055_2
  s055_2 -.-> s055
  s053 --> s075_1
  s065 --> s075_1
  s075_1 -.-> s075
  s075_1 --> s075_2
  s049 --> s075_2
  s063 --> s075_2
  s075_2 -.-> s075
  s052 --> s058_1
  s049 --> s058_1
  s058_1 -.-> s058
  s058_1 --> s058_2
  s058_2 -.-> s058
  s058_1 --> s058_3
  s058_3 -.-> s058
  s044 --> s064_1
  s010 --> s064_1
  s064_1 -.-> s064
  s064_1 --> s064_2
  s053 --> s064_2
  s064_2 -.-> s064
  s053 --> s065_1
  s054 --> s065_1
  s065_1 -.-> s065
  s065_1 --> s065_2
  s065_2 -.-> s065
  s018 --> s067_1
  s019 --> s067_1
  s067_1 -.-> s067
  s067_1 --> s067_2
  s063 --> s067_2
  s059 --> s067_2
  s067_2 -.-> s067
  s056 --> s077_1
  s062 --> s077_1
  s037 --> s077_1
  s064 --> s077_1
  s077_1 -.-> s077
  s018 --> s077_2
  s062 --> s077_2
  s077_2 -.-> s077
  s056 --> s077_3
  s062 --> s077_3
  s064 --> s077_3
  s045 --> s077_3
  s077_3 -.-> s077
  s056 --> s078_1
  s062 --> s078_1
  s040 --> s078_1
  s037 --> s078_1
  s071 --> s078_1
  s078_1 -.-> s078
  s078_1 --> s078_2
  s061 --> s078_2
  s053 --> s078_2
  s054 --> s078_2
  s070 --> s078_2
  s068 --> s078_2
  s078_2 -.-> s078
  s029 --> s079_1
  s079_1 -.-> s079
  s079_1 --> s079_2
  s042 --> s079_2
  s036 --> s079_2
  s041 --> s079_2
  s079_2 -.-> s079
  s079 --> s080_1
  s066 --> s080_1
  s065 --> s080_1
  s080_1 -.-> s080
  s080_1 --> s080_2
  s067 --> s080_2
  s080_2 -.-> s080
  s080 --> s081_1
  s081_1 -.-> s081
  s081_1 --> s081_2
  s075 --> s081_2
  s081_2 -.-> s081
  s045 --> s082_1
  s062 --> s082_1
  s082_1 -.-> s082
  s082_1 --> s082_2
  s080 --> s082_2
  s082_2 -.-> s082
  s019 --> s082_3
  s082_3 -.-> s082
  s026 --> s083_1
  s047 --> s083_1
  s083_1 -.-> s083
  s083_1 --> s083_2
  s078 --> s083_2
  s041 --> s083_2
  s083_2 -.-> s083
  s010 --> s030
  s058 --> s070
  s082_1 --> s076
  s010 --> s085
```

## Review of 2026-12-07: splits and fixes

Every issue was checked against one rule: one agent, one sitting of a few hours, one pull request. Issues that mixed layers (API, sync, web), several screens or several unrelated deliverables were split.

| Umbrella | Sub-issues |
| --- | --- |
| 008 [#65](https://github.com/Hagrid862/Thrustq/issues/65) | 008.1 [#150](https://github.com/Hagrid862/Thrustq/issues/150) Sync protocol spec document; 008.2 [#151](https://github.com/Hagrid862/Thrustq/issues/151) Sync shared zod schemas, mutation registry type and test vectors |
| 009 [#66](https://github.com/Hagrid862/Thrustq/issues/66) | 009.1 [#152](https://github.com/Hagrid862/Thrustq/issues/152) Change log, workspace counter and the change writer; 009.2 [#153](https://github.com/Hagrid862/Thrustq/issues/153) Push endpoint, mutation handler framework and idempotency; 009.3 [#154](https://github.com/Hagrid862/Thrustq/issues/154) Push batch semantics: dependent rejections and the push vectors |
| 010 [#67](https://github.com/Hagrid862/Thrustq/issues/67) | 010.1 [#155](https://github.com/Hagrid862/Thrustq/issues/155) Pull endpoint: cursor, visibility filter and protocol version; 010.2 [#156](https://github.com/Hagrid862/Thrustq/issues/156) Pull: purge, bootstrap, reset and redacted references; 010.3 [#157](https://github.com/Hagrid862/Thrustq/issues/157) Pull: team, workspace and user scopes, vectors and first-sync budget |
| 012 [#69](https://github.com/Hagrid862/Thrustq/issues/69) | 012.1 [#158](https://github.com/Hagrid862/Thrustq/issues/158) Components: button, icon button, keycap and segmented control; 012.2 [#159](https://github.com/Hagrid862/Thrustq/issues/159) Components: avatar, status and priority icons, label and filter chips |
| 013 [#70](https://github.com/Hagrid862/Thrustq/issues/70) | 013.1 [#160](https://github.com/Hagrid862/Thrustq/issues/160) Headless primitive library, text input, textarea, field, checkbox, toggle; 013.2 [#161](https://github.com/Hagrid862/Thrustq/issues/161) Generic picker: combobox in a popover |
| 014 [#71](https://github.com/Hagrid862/Thrustq/issues/71) | 014.1 [#162](https://github.com/Hagrid862/Thrustq/issues/162) Shared overlay layer: popover, tooltip and confirmation dialog; 014.2 [#163](https://github.com/Hagrid862/Thrustq/issues/163) Dropdown menu and context menu with shortcut hints |
| 017 [#74](https://github.com/Hagrid862/Thrustq/issues/74) | 017.1 [#164](https://github.com/Hagrid862/Thrustq/issues/164) Local database: Dexie schema, mutation queue, cursor, version reset, full delete; 017.2 [#165](https://github.com/Hagrid862/Thrustq/issues/165) In-memory indexes and reactive selectors |
| 018 [#75](https://github.com/Hagrid862/Thrustq/issues/75) | 018.1 [#166](https://github.com/Hagrid862/Thrustq/issues/166) Sync engine: mutate, shared mutators and the persistent queue; 018.2 [#167](https://github.com/Hagrid862/Thrustq/issues/167) Sync engine: pull loop, rebase, bootstrap and reset; 018.3 [#168](https://github.com/Hagrid862/Thrustq/issues/168) Sync engine: rejections, purge, connection state and sync status |
| 019 [#76](https://github.com/Hagrid862/Thrustq/issues/76) | 019.1 [#169](https://github.com/Hagrid862/Thrustq/issues/169) Shell C layout, route structure, Not found and error boundary; 019.2 [#170](https://github.com/Hagrid862/Thrustq/issues/170) Sidebar collapse, peek, tablet overlay and phone drawer frame |
| 023 [#80](https://github.com/Hagrid862/Thrustq/issues/80) | 023.1 [#171](https://github.com/Hagrid862/Thrustq/issues/171) Sign-in request endpoint: link token, code, eligibility, email; 023.2 [#172](https://github.com/Hagrid862/Thrustq/issues/172) Sign-in rate limits per email and per IP |
| 026 [#83](https://github.com/Hagrid862/Thrustq/issues/83) | 026.1 [#173](https://github.com/Hagrid862/Thrustq/issues/173) Auth split layout, sign-in email screen and invite-only state; 026.2 [#174](https://github.com/Hagrid862/Thrustq/issues/174) Check your email, code entry, expired states and the magic-link page |
| 032 [#89](https://github.com/Hagrid862/Thrustq/issues/89) | 032.1 [#175](https://github.com/Hagrid862/Thrustq/issues/175) Private project members: add and remove; 032.2 [#176](https://github.com/Hagrid862/Thrustq/issues/176) Make private, make public and the impact dry-run |
| 033 [#90](https://github.com/Hagrid862/Thrustq/issues/90) | 033.1 [#177](https://github.com/Hagrid862/Thrustq/issues/177) Organization rows in pull: team and workspace scopes, user directory; 033.2 [#178](https://github.com/Hagrid862/Thrustq/issues/178) Organization data in the local copy and selectors |
| 035 [#92](https://github.com/Hagrid862/Thrustq/issues/92) | 035.1 [#179](https://github.com/Hagrid862/Thrustq/issues/179) Create team dialog; 035.2 [#180](https://github.com/Hagrid862/Thrustq/issues/180) Team settings page: rename and members |
| 036 [#93](https://github.com/Hagrid862/Thrustq/issues/93) | 036.1 [#181](https://github.com/Hagrid862/Thrustq/issues/181) Create project dialog; 036.2 [#182](https://github.com/Hagrid862/Thrustq/issues/182) Project settings page: rename, access and members |
| 039 [#96](https://github.com/Hagrid862/Thrustq/issues/96) | 039.1 [#183](https://github.com/Hagrid862/Thrustq/issues/183) Background jobs: pg-boss, worker and the cleanup schedule; 039.2 [#184](https://github.com/Hagrid862/Thrustq/issues/184) Invitations: table, create, list, revoke and the queued email |
| 047 [#104](https://github.com/Hagrid862/Thrustq/issues/104) | 047.1 [#185](https://github.com/Hagrid862/Thrustq/issues/185) Safe Markdown renderer; 047.2 [#186](https://github.com/Hagrid862/Thrustq/issues/186) Multi-line Markdown editor |
| 049 [#106](https://github.com/Hagrid862/Thrustq/issues/106) | 049.1 [#187](https://github.com/Hagrid862/Thrustq/issues/187) Issue page: route, header, title, description display, Not found; 049.2 [#188](https://github.com/Hagrid862/Thrustq/issues/188) Issue properties: pickers, shortcuts and the layout below 1024 px |
| 051 [#108](https://github.com/Hagrid862/Thrustq/issues/108) | 051.1 [#189](https://github.com/Hagrid862/Thrustq/issues/189) Project view header and list states; 051.2 [#190](https://github.com/Hagrid862/Thrustq/issues/190) Issue rows grouped by status, virtualized |
| 055 [#112](https://github.com/Hagrid862/Thrustq/issues/112) | 055.1 [#191](https://github.com/Hagrid862/Thrustq/issues/191) Board keyboard: arrow selection, Enter and inline pickers; 055.2 [#192](https://github.com/Hagrid862/Thrustq/issues/192) Board drag and drop |
| 058 [#115](https://github.com/Hagrid862/Thrustq/issues/115) | 058.1 [#193](https://github.com/Hagrid862/Thrustq/issues/193) Command menu shell: ⌘K, results list, nested steps, navigation; 058.2 [#194](https://github.com/Hagrid862/Thrustq/issues/194) Command menu: issue actions for the current context; 058.3 [#195](https://github.com/Hagrid862/Thrustq/issues/195) Command menu: jump to an issue by title or ID |
| 064 [#121](https://github.com/Hagrid862/Thrustq/issues/121) | 064.1 [#196](https://github.com/Hagrid862/Thrustq/issues/196) Assignment marker: server rule, user scope and mark as seen; 064.2 [#197](https://github.com/Hagrid862/Thrustq/issues/197) Assignment marker: dot in My issues and the sidebar count |
| 065 [#122](https://github.com/Hagrid862/Thrustq/issues/122) | 065.1 [#198](https://github.com/Hagrid862/Thrustq/issues/198) Filter model: state, URL, predicate, filter bar chips, no results; 065.2 [#199](https://github.com/Hagrid862/Thrustq/issues/199) Filters panel: five collapsible sections |
| 067 [#124](https://github.com/Hagrid862/Thrustq/issues/124) | 067.1 [#200](https://github.com/Hagrid862/Thrustq/issues/200) Offline and syncing indicator in the shell; 067.2 [#201](https://github.com/Hagrid862/Thrustq/issues/201) Online-only actions, rejected and purged change notices, offline table tests |
| 069 [#126](https://github.com/Hagrid862/Thrustq/issues/126) | 069.1 [#202](https://github.com/Hagrid862/Thrustq/issues/202) Sub-issues: `issue.set_parent` mutation; 069.2 [#203](https://github.com/Hagrid862/Thrustq/issues/203) Sub-issues block in the issue view |
| 073 [#130](https://github.com/Hagrid862/Thrustq/issues/130) | 073.1 [#204](https://github.com/Hagrid862/Thrustq/issues/204) Archive a project; 073.2 [#205](https://github.com/Hagrid862/Thrustq/issues/205) Project progress: done out of total |
| 075 [#132](https://github.com/Hagrid862/Thrustq/issues/132) | 075.1 [#206](https://github.com/Hagrid862/Thrustq/issues/206) Phone web: list, navigation drawer and filters drawer; 075.2 [#207](https://github.com/Hagrid862/Thrustq/issues/207) Phone web: issue view, bottom-sheet pickers and light edits |
| 077 [#134](https://github.com/Hagrid862/Thrustq/issues/134) | 077.1 [#208](https://github.com/Hagrid862/Thrustq/issues/208) Property-based sync tests on the API; 077.2 [#209](https://github.com/Hagrid862/Thrustq/issues/209) Client fault-injection tests; 077.3 [#210](https://github.com/Hagrid862/Thrustq/issues/210) Test vectors for every MVP mutation |
| 078 [#135](https://github.com/Hagrid862/Thrustq/issues/135) | 078.1 [#211](https://github.com/Hagrid862/Thrustq/issues/211) Leak suite: server read paths and owner actions; 078.2 [#212](https://github.com/Hagrid862/Thrustq/issues/212) Leak suite: client read paths |
| 079 [#136](https://github.com/Hagrid862/Thrustq/issues/136) | 079.1 [#213](https://github.com/Hagrid862/Thrustq/issues/213) Playwright harness on the production images and the first-run flow; 079.2 [#214](https://github.com/Hagrid862/Thrustq/issues/214) End-to-end: team, project and invitation flows |
| 080 [#137](https://github.com/Hagrid862/Thrustq/issues/137) | 080.1 [#215](https://github.com/Hagrid862/Thrustq/issues/215) End-to-end: the two-person issue loop, keyboard only; 080.2 [#216](https://github.com/Hagrid862/Thrustq/issues/216) End-to-end: access loss, refresh, closed tab and connection drop |
| 081 [#138](https://github.com/Hagrid862/Thrustq/issues/138) | 081.1 [#217](https://github.com/Hagrid862/Thrustq/issues/217) Automated axe checks in the end-to-end tests; 081.2 [#218](https://github.com/Hagrid862/Thrustq/issues/218) Manual accessibility checklist over every screen |
| 082 [#139](https://github.com/Hagrid862/Thrustq/issues/139) | 082.1 [#219](https://github.com/Hagrid862/Thrustq/issues/219) Seed script: 1,000 issues across several projects; 082.2 [#220](https://github.com/Hagrid862/Thrustq/issues/220) Measure the performance success criteria; 082.3 [#221](https://github.com/Hagrid862/Thrustq/issues/221) JavaScript bundle size budget in CI |
| 083 [#140](https://github.com/Hagrid862/Thrustq/issues/140) | 083.1 [#222](https://github.com/Hagrid862/Thrustq/issues/222) Security headers, CSP and cookie flags; 083.2 [#223](https://github.com/Hagrid862/Thrustq/issues/223) Security review and dependency audit |

Other fixes:

- Added 038a [#224](https://github.com/Hagrid862/Thrustq/issues/224) Workspace settings: rename the workspace: a Must in the MVP scope that had an API issue but no screen.
- 027 [#84](https://github.com/Hagrid862/Thrustq/issues/84): The workspace menu arrives with the sidebar (#91). Build the sign-out action and its dialog here with a temporary entry in the shell; #91 moves the entry into the workspace menu.
- 030 [#87](https://github.com/Hagrid862/Thrustq/issues/87): Added blocker #67: the purge criterion needs sync pull. Added criterion: the number of issues that will be unassigned (for the remove confirmation of #92) comes from a dry-run endpoint, like the one of #89.
- 037 [#94](https://github.com/Hagrid862/Thrustq/issues/94): Added criterion: the impact numbers for the remove confirmation of #95 (issues being unassigned) come from a dry-run endpoint.
- 043 [#100](https://github.com/Hagrid862/Thrustq/issues/100): Clarified: this issue returns the number and the shared mutator shows `WEB-?`. The redirect from the UUID URL to the canonical URL is web work and is built and tested in the issue view (#106).
- 070 [#127](https://github.com/Hagrid862/Thrustq/issues/127): Added blocker #115 and scope: the command menu lands earlier in the order, so the three copy entries of the command menu are added here, not in #115.
- 076 [#133](https://github.com/Hagrid862/Thrustq/issues/133): Added blocker: the seed script (split out of #139), because the acceptance criterion uses the seeded 1,000-issue workspace. Clarified scope: an owner-only API endpoint plus one "Export data" entry in the workspace menu that downloads the file (not prototyped: a menu item and a toast).
- 085 [#142](https://github.com/Hagrid862/Thrustq/issues/142): Added blocker #67: the smoke script runs a pull.
- 008.2: added the missing blocker 003 (the schemas must compile into the OpenAPI contract).
- 064.1: the marker's server rule is blocked by 044 and 010, not by the My issues screen.
- 078.2: added the missing blockers 053 (My issues) and 054 (board). 079.2: added the missing blocker 041 (Invite dialog).
- 082.1 (seed script) no longer waits for the end-to-end tests, and 082.3 (bundle budget) can start once the shell exists.
- 083.1 is new work: security headers and CSP were reviewed in 083 but built nowhere.
- 039.2 implements the "invited address" sign-in rule that 023 needs but could not build before invitations exist.
- Overlaps removed: the copy entries of the command menu (058 and 070), the phone drawer and tablet sidebar (019, 034, 075), temporary IDs and rejection toasts (018, 048, 067).
- No issue was found to be post-MVP, no duplicates were closed, and no labels had to change on existing issues.

## Needs Nikodem

Every pull request needs his review and merge. These issues need more than that:

| Order | Issue | What |
| --- | --- | --- |
| 001 | [#58](https://github.com/Hagrid862/Thrustq/issues/58) Merge the setup pull requests in order | Review and merge the four PRs. Order: #43, then #44 and #45 (retarget to `dev` first), #42 any time. |
| 021 | [#78](https://github.com/Hagrid862/Thrustq/issues/78) Resend account, sender domain and API key | Account, a domain you own, DNS records and the API key. Steps are in `docs/guides/setup.md` under Email. |
| 084 | [#141](https://github.com/Hagrid862/Thrustq/issues/141) Deploy to Railway | Railway account and billing, GitHub app access, `railway login`, apply the config, generate the domain, merge `dev` into `main`. |
| 085 | [#142](https://github.com/Hagrid862/Thrustq/issues/142) Production configuration and smoke test | Set the secrets and the allowlist in Railway variables (the agent provides the names and generates nothing that leaves your machine). |
| 086 | [#143](https://github.com/Hagrid862/Thrustq/issues/143) Monitoring, logs and alerts | Choose and create the error tracking and uptime accounts, and decide where alerts go. |
| 087 | [#144](https://github.com/Hagrid862/Thrustq/issues/144) Database backups and a restore drill | Create the R2 token for the nightly dump and run the restore drill on a local database ([database backups](guides/backups.md)). |
| 089 | [#146](https://github.com/Hagrid862/Thrustq/issues/146) MVP acceptance and dogfooding | Invite a second person, run the two weeks, and make the final call. |

021 (Resend) and 084 (Railway) have no code blockers: they can be done at any time and are listed where they are needed at the latest.

## Should items, in drop order

If time runs short, drop from the bottom of this list first. A dropped item becomes a post-MVP issue (success criterion 11).

- 068 [#125](https://github.com/Hagrid862/Thrustq/issues/125) Activity on the issue
- 069 [#126](https://github.com/Hagrid862/Thrustq/issues/126) Sub-issues
- 070 [#127](https://github.com/Hagrid862/Thrustq/issues/127) Copy issue ID, link and prompt
- 071 [#128](https://github.com/Hagrid862/Thrustq/issues/128) Saved views: storage and sync
- 072 [#129](https://github.com/Hagrid862/Thrustq/issues/129) Saved views: save, open, update, delete
- 073 [#130](https://github.com/Hagrid862/Thrustq/issues/130) Archive a project and show project progress
- 074 [#131](https://github.com/Hagrid862/Thrustq/issues/131) Full-text search in descriptions and comments
- 075 [#132](https://github.com/Hagrid862/Thrustq/issues/132) Narrow screens and phone web
- 076 [#133](https://github.com/Hagrid862/Thrustq/issues/133) Export workspace data

Due date is a Should inside 044 and 049, kept as a separate mutation so it can be dropped too.

## Post-MVP placeholders

- [#147](https://github.com/Hagrid862/Thrustq/issues/147) Cycles: sprints with rollover (post-MVP)
- [#148](https://github.com/Hagrid862/Thrustq/issues/148) Notification inbox, mentions, email and push (post-MVP)
- [#149](https://github.com/Hagrid862/Thrustq/issues/149) Advanced filters: and / or, negation (post-MVP)
- [#56](https://github.com/Hagrid862/Thrustq/issues/56) API and webhooks (post-MVP)
- [#57](https://github.com/Hagrid862/Thrustq/issues/57) Import from Linear / GitHub Issues / Jira (post-MVP)
- [#41](https://github.com/Hagrid862/Thrustq/issues/41) Persist group collapse state per account ([design](architecture/group-collapse-state.md), shared rules in pull request #45)
- Archived projects: a list of them and unarchiving (F20 does not design either; found in [#204](https://github.com/Hagrid862/Thrustq/issues/204), `project.archive` is one-way until then)

## Existing work this plan builds on

| Issue | What it already covers | Used by |
| --- | --- | --- |
| [#30](https://github.com/Hagrid862/Thrustq/issues/30) ADR 0003 | Stack, auth design, jobs, hosting | every backend issue |
| [#31](https://github.com/Hagrid862/Thrustq/issues/31) Sync spike (pull request #42) | Engine choice, five test cases, schema with the visibility view, benchmark | 007 to 010 |
| [#32](https://github.com/Hagrid862/Thrustq/issues/32) Project setup (pull request #43) | Monorepo, Biome, Vitest, CI, images, Railway config, setup guide | 001, 084, 085 |
| [#40](https://github.com/Hagrid862/Thrustq/issues/40) Icon wrapper (pull request #44) | The `Icon` component | 012 |
| [#41](https://github.com/Hagrid862/Thrustq/issues/41) Collapse state (pull request #45) | `issue-status.ts` and the collapse rules in `packages/shared` | 006, 051 |
| [#14](https://github.com/Hagrid862/Thrustq/issues/14) to [#39](https://github.com/Hagrid862/Thrustq/issues/39) Design system and prototypes | Tokens, components and screens in Figma and `docs/design/` | 011 to 015 and every screen |
| [#10](https://github.com/Hagrid862/Thrustq/issues/10) User model | Decisions D1 to D3; the written data model was still owed | 002 |

## First five

1. [#58](https://github.com/Hagrid862/Thrustq/issues/58) Merge the setup pull requests in order (Nikodem)
2. [#59](https://github.com/Hagrid862/Thrustq/issues/59) Write the data model and permission rule (agent)
3. [#60](https://github.com/Hagrid862/Thrustq/issues/60) API skeleton: modules, validation, errors, configuration (agent)
4. [#61](https://github.com/Hagrid862/Thrustq/issues/61) Drizzle, migrations and the database test harness (agent)
5. [#62](https://github.com/Hagrid862/Thrustq/issues/62) Schema: users, workspace, teams, projects and memberships (agent)

002 has no blocker and can start before the setup is merged. 021 (Resend account) can be done by Nikodem in parallel.
