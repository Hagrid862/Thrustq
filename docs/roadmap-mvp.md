# MVP roadmap

> Umbrella: [#46](https://github.com/Hagrid862/Thrustq/issues/46) MVP · Scope: [MVP scope](product/mvp-scope.md) · Architecture: [ADR 0002](architecture/decisions/0002-offline-and-sync-model.md), [ADR 0003](architecture/decisions/0003-backend-and-database.md)
>
> **Status:** planned on 2026-12-07. 89 ordered issues, 3 post-MVP placeholders, 12 parent issues.

The ordered list of GitHub issues that takes Thrustq from the merged setup to the MVP. The issues are the source of truth for scope and acceptance criteria. This file is the source of truth for **order**.

## How to read this

- **Order** is the sequence number in each issue title (`[012]`). Work top to bottom. An issue can start when everything in "Depends on" is merged, or as a stacked pull request on its blocker's branch.
- **Size:** S is about an hour or two, M a few hours, L most of a day for one agent. Split an L if it grows.
- **Who:** agent, Nikodem, or both. Agents open pull requests into `dev` and never merge. Documentation-only issues are committed to `dev`.
- **Split:** Must, or Should (first to drop, label `should`). Later items are placeholders with the label `post-mvp`.
- "Blocked by" is also recorded as a GitHub issue dependency, and every issue is a sub-issue of its milestone's parent.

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
| 008 | [#65](https://github.com/Hagrid862/Thrustq/issues/65) Sync protocol spec, shared types and test vectors | Tech Stack & Foundations | 002 [#59](https://github.com/Hagrid862/Thrustq/issues/59), 001 [#58](https://github.com/Hagrid862/Thrustq/issues/58) | M | agent |
| 009 | [#66](https://github.com/Hagrid862/Thrustq/issues/66) Sync push: change log, named mutations, idempotency | Tech Stack & Foundations | 008 [#65](https://github.com/Hagrid862/Thrustq/issues/65), 006 [#63](https://github.com/Hagrid862/Thrustq/issues/63), 007 [#64](https://github.com/Hagrid862/Thrustq/issues/64), 003 [#60](https://github.com/Hagrid862/Thrustq/issues/60) | L | agent |
| 010 | [#67](https://github.com/Hagrid862/Thrustq/issues/67) Sync pull: cursor, visibility filter, purge, bootstrap, reset | Tech Stack & Foundations | 009 [#66](https://github.com/Hagrid862/Thrustq/issues/66) | L | agent |
| 011 | [#68](https://github.com/Hagrid862/Thrustq/issues/68) Design tokens in code: Style Dictionary, Tailwind 4 theme, light and dark | Tech Stack & Foundations | 001 [#58](https://github.com/Hagrid862/Thrustq/issues/58) | M | agent |
| 012 | [#69](https://github.com/Hagrid862/Thrustq/issues/69) Components: buttons, keycaps, avatar, status and priority icons, chips | Tech Stack & Foundations | 011 [#68](https://github.com/Hagrid862/Thrustq/issues/68) | M | agent |
| 013 | [#70](https://github.com/Hagrid862/Thrustq/issues/70) Components: inputs, fields, toggle and the picker base | Tech Stack & Foundations | 012 [#69](https://github.com/Hagrid862/Thrustq/issues/69) | M | agent |
| 014 | [#71](https://github.com/Hagrid862/Thrustq/issues/71) Components: menu, dialog, popover, tooltip | Tech Stack & Foundations | 013 [#70](https://github.com/Hagrid862/Thrustq/issues/70) | M | agent |
| 015 | [#72](https://github.com/Hagrid862/Thrustq/issues/72) Components: toast, skeleton, empty and error states | Tech Stack & Foundations | 012 [#69](https://github.com/Hagrid862/Thrustq/issues/69) | S | agent |
| 016 | [#73](https://github.com/Hagrid862/Thrustq/issues/73) Web API client from the OpenAPI contract and route protection | Tech Stack & Foundations | 003 [#60](https://github.com/Hagrid862/Thrustq/issues/60) | S | agent |
| 017 | [#74](https://github.com/Hagrid862/Thrustq/issues/74) Web local copy: IndexedDB store and in-memory indexes | Tech Stack & Foundations | 008 [#65](https://github.com/Hagrid862/Thrustq/issues/65) | L | agent |
| 018 | [#75](https://github.com/Hagrid862/Thrustq/issues/75) Web sync engine: optimistic mutations, queue, pull, rebase | Tech Stack & Foundations | 017 [#74](https://github.com/Hagrid862/Thrustq/issues/74), 010 [#67](https://github.com/Hagrid862/Thrustq/issues/67), 016 [#73](https://github.com/Hagrid862/Thrustq/issues/73), 015 [#72](https://github.com/Hagrid862/Thrustq/issues/72) | L | agent |
| 019 | [#76](https://github.com/Hagrid862/Thrustq/issues/76) App shell C: sidebar frame, header card, content card, routes | Tech Stack & Foundations | 014 [#71](https://github.com/Hagrid862/Thrustq/issues/71), 015 [#72](https://github.com/Hagrid862/Thrustq/issues/72), 016 [#73](https://github.com/Hagrid862/Thrustq/issues/73) | M | agent |
| 020 | [#77](https://github.com/Hagrid862/Thrustq/issues/77) Keyboard shortcut registry and selection model | Command menu and keyboard shortcuts | 019 [#76](https://github.com/Hagrid862/Thrustq/issues/76) | M | agent |
| 021 | [#78](https://github.com/Hagrid862/Thrustq/issues/78) Resend account, sender domain and API key | Authentication and workspace invitations | none | S | Nikodem |
| 022 | [#79](https://github.com/Hagrid862/Thrustq/issues/79) Mail module: Resend transport, local transport, sign-in email | Authentication and workspace invitations | 003 [#60](https://github.com/Hagrid862/Thrustq/issues/60) | S | agent |
| 023 | [#80](https://github.com/Hagrid862/Thrustq/issues/80) Sign-in request: email, link token, code, rate limits | Authentication and workspace invitations | 022 [#79](https://github.com/Hagrid862/Thrustq/issues/79), 005 [#62](https://github.com/Hagrid862/Thrustq/issues/62) | M | agent |
| 024 | [#81](https://github.com/Hagrid862/Thrustq/issues/81) Sign-in confirmation and sessions | Authentication and workspace invitations | 023 [#80](https://github.com/Hagrid862/Thrustq/issues/80) | M | agent |
| 025 | [#82](https://github.com/Hagrid862/Thrustq/issues/82) Session guard, Origin check, current user and sign-out endpoints | Authentication and workspace invitations | 024 [#81](https://github.com/Hagrid862/Thrustq/issues/81) | S | agent |
| 026 | [#83](https://github.com/Hagrid862/Thrustq/issues/83) Sign-in screens | Authentication and workspace invitations | 025 [#82](https://github.com/Hagrid862/Thrustq/issues/82), 013 [#70](https://github.com/Hagrid862/Thrustq/issues/70), 019 [#76](https://github.com/Hagrid862/Thrustq/issues/76) | M | agent |
| 027 | [#84](https://github.com/Hagrid862/Thrustq/issues/84) Sign out and local data removal | Authentication and workspace invitations | 026 [#83](https://github.com/Hagrid862/Thrustq/issues/83), 018 [#75](https://github.com/Hagrid862/Thrustq/issues/75) | S | agent |
| 028 | [#85](https://github.com/Hagrid862/Thrustq/issues/85) Workspace API: create, rename, first team and Triage project | Teams, projects, and cycles | 025 [#82](https://github.com/Hagrid862/Thrustq/issues/82), 009 [#66](https://github.com/Hagrid862/Thrustq/issues/66) | M | agent |
| 029 | [#86](https://github.com/Hagrid862/Thrustq/issues/86) First run: name the workspace and land in the app | Teams, projects, and cycles | 028 [#85](https://github.com/Hagrid862/Thrustq/issues/85), 026 [#83](https://github.com/Hagrid862/Thrustq/issues/83) | S | agent |
| 030 | [#87](https://github.com/Hagrid862/Thrustq/issues/87) Teams API: create, rename, members | Teams, projects, and cycles | 028 [#85](https://github.com/Hagrid862/Thrustq/issues/85) | M | agent |
| 031 | [#88](https://github.com/Hagrid862/Thrustq/issues/88) Projects API: create, rename, prefix | Teams, projects, and cycles | 030 [#87](https://github.com/Hagrid862/Thrustq/issues/87) | M | agent |
| 032 | [#89](https://github.com/Hagrid862/Thrustq/issues/89) Project access: private members, make private, make public | Teams, projects, and cycles | 031 [#88](https://github.com/Hagrid862/Thrustq/issues/88) | M | agent |
| 033 | [#90](https://github.com/Hagrid862/Thrustq/issues/90) Organization data in sync and the local copy | Teams, projects, and cycles | 032 [#89](https://github.com/Hagrid862/Thrustq/issues/89), 018 [#75](https://github.com/Hagrid862/Thrustq/issues/75) | M | agent |
| 034 | [#91](https://github.com/Hagrid862/Thrustq/issues/91) Sidebar: My issues, teams, projects, workspace menu | Teams, projects, and cycles | 033 [#90](https://github.com/Hagrid862/Thrustq/issues/90), 019 [#76](https://github.com/Hagrid862/Thrustq/issues/76) | M | agent |
| 035 | [#92](https://github.com/Hagrid862/Thrustq/issues/92) Create team and team settings | Teams, projects, and cycles | 034 [#91](https://github.com/Hagrid862/Thrustq/issues/91) | M | agent |
| 036 | [#93](https://github.com/Hagrid862/Thrustq/issues/93) Create project and project settings | Teams, projects, and cycles | 035 [#92](https://github.com/Hagrid862/Thrustq/issues/92) | M | agent |
| 037 | [#94](https://github.com/Hagrid862/Thrustq/issues/94) Workspace members API: roles and removal | Teams, projects, and cycles | 032 [#89](https://github.com/Hagrid862/Thrustq/issues/89) | M | agent |
| 038 | [#95](https://github.com/Hagrid862/Thrustq/issues/95) Workspace members page | Teams, projects, and cycles | 037 [#94](https://github.com/Hagrid862/Thrustq/issues/94), 034 [#91](https://github.com/Hagrid862/Thrustq/issues/91) | M | agent |
| 039 | [#96](https://github.com/Hagrid862/Thrustq/issues/96) Invitations API: create, list, revoke, queued email | Authentication and workspace invitations | 032 [#89](https://github.com/Hagrid862/Thrustq/issues/89), 022 [#79](https://github.com/Hagrid862/Thrustq/issues/79) | M | agent |
| 040 | [#97](https://github.com/Hagrid862/Thrustq/issues/97) Accept invitation API | Authentication and workspace invitations | 039 [#96](https://github.com/Hagrid862/Thrustq/issues/96), 024 [#81](https://github.com/Hagrid862/Thrustq/issues/81) | M | agent |
| 041 | [#98](https://github.com/Hagrid862/Thrustq/issues/98) Invite people dialog and pending invitations | Authentication and workspace invitations | 039 [#96](https://github.com/Hagrid862/Thrustq/issues/96), 038 [#95](https://github.com/Hagrid862/Thrustq/issues/95) | M | agent |
| 042 | [#99](https://github.com/Hagrid862/Thrustq/issues/99) Accept invitation screens | Authentication and workspace invitations | 040 [#97](https://github.com/Hagrid862/Thrustq/issues/97), 026 [#83](https://github.com/Hagrid862/Thrustq/issues/83) | M | agent |
| 043 | [#100](https://github.com/Hagrid862/Thrustq/issues/100) Issue creation: mutation, numbering, Activity recording | Issues | 028 [#85](https://github.com/Hagrid862/Thrustq/issues/85), 033 [#90](https://github.com/Hagrid862/Thrustq/issues/90) | M | agent |
| 044 | [#101](https://github.com/Hagrid862/Thrustq/issues/101) Issue field mutations: title, description, status, priority, assignee, due date | Issues | 043 [#100](https://github.com/Hagrid862/Thrustq/issues/100) | M | agent |
| 045 | [#102](https://github.com/Hagrid862/Thrustq/issues/102) Labels: workspace list, create, add and remove on issues | Issues | 043 [#100](https://github.com/Hagrid862/Thrustq/issues/100) | S | agent |
| 046 | [#103](https://github.com/Hagrid862/Thrustq/issues/103) Issue pickers: status, priority, assignee, labels, project | Issues | 013 [#70](https://github.com/Hagrid862/Thrustq/issues/70), 033 [#90](https://github.com/Hagrid862/Thrustq/issues/90), 045 [#102](https://github.com/Hagrid862/Thrustq/issues/102) | M | agent |
| 047 | [#104](https://github.com/Hagrid862/Thrustq/issues/104) Markdown renderer and editor | Issues | 013 [#70](https://github.com/Hagrid862/Thrustq/issues/70) | M | agent |
| 048 | [#105](https://github.com/Hagrid862/Thrustq/issues/105) Create issue dialog: quick and expanded | Issues | 046 [#103](https://github.com/Hagrid862/Thrustq/issues/103), 047 [#104](https://github.com/Hagrid862/Thrustq/issues/104), 043 [#100](https://github.com/Hagrid862/Thrustq/issues/100), 018 [#75](https://github.com/Hagrid862/Thrustq/issues/75) | M | agent |
| 049 | [#106](https://github.com/Hagrid862/Thrustq/issues/106) Issue view: header, title, properties | Issues | 046 [#103](https://github.com/Hagrid862/Thrustq/issues/103), 047 [#104](https://github.com/Hagrid862/Thrustq/issues/104), 044 [#101](https://github.com/Hagrid862/Thrustq/issues/101), 019 [#76](https://github.com/Hagrid862/Thrustq/issues/76) | L | agent |
| 050 | [#107](https://github.com/Hagrid862/Thrustq/issues/107) Description autosave and conflict draft | Issues | 049 [#106](https://github.com/Hagrid862/Thrustq/issues/106) | M | agent |
| 051 | [#108](https://github.com/Hagrid862/Thrustq/issues/108) Issue list: grouped by status | List and board views | 044 [#101](https://github.com/Hagrid862/Thrustq/issues/101), 048 [#105](https://github.com/Hagrid862/Thrustq/issues/105), 034 [#91](https://github.com/Hagrid862/Thrustq/issues/91) | L | agent |
| 052 | [#109](https://github.com/Hagrid862/Thrustq/issues/109) List: keyboard selection and inline editing | List and board views | 051 [#108](https://github.com/Hagrid862/Thrustq/issues/108), 020 [#77](https://github.com/Hagrid862/Thrustq/issues/77) | M | agent |
| 053 | [#110](https://github.com/Hagrid862/Thrustq/issues/110) My issues and the team list | List and board views | 052 [#109](https://github.com/Hagrid862/Thrustq/issues/109) | M | agent |
| 054 | [#111](https://github.com/Hagrid862/Thrustq/issues/111) Board: status columns and cards | List and board views | 051 [#108](https://github.com/Hagrid862/Thrustq/issues/108) | M | agent |
| 055 | [#112](https://github.com/Hagrid862/Thrustq/issues/112) Board: drag and drop, arrow keys, inline pickers | List and board views | 054 [#111](https://github.com/Hagrid862/Thrustq/issues/111), 052 [#109](https://github.com/Hagrid862/Thrustq/issues/109) | M | agent |
| 056 | [#113](https://github.com/Hagrid862/Thrustq/issues/113) Move an issue to another project: new ID and alias | Issues | 044 [#101](https://github.com/Hagrid862/Thrustq/issues/101) | M | agent |
| 057 | [#114](https://github.com/Hagrid862/Thrustq/issues/114) Old ID redirects in the web app | Issues | 056 [#113](https://github.com/Hagrid862/Thrustq/issues/113), 049 [#106](https://github.com/Hagrid862/Thrustq/issues/106) | S | agent |
| 058 | [#115](https://github.com/Hagrid862/Thrustq/issues/115) Command menu: actions and jump to issue | Command menu and keyboard shortcuts | 052 [#109](https://github.com/Hagrid862/Thrustq/issues/109), 049 [#106](https://github.com/Hagrid862/Thrustq/issues/106) | L | agent |
| 059 | [#116](https://github.com/Hagrid862/Thrustq/issues/116) Move to project: command menu step and confirmation | Command menu and keyboard shortcuts | 058 [#115](https://github.com/Hagrid862/Thrustq/issues/115), 056 [#113](https://github.com/Hagrid862/Thrustq/issues/113), 057 [#114](https://github.com/Hagrid862/Thrustq/issues/114) | S | agent |
| 060 | [#117](https://github.com/Hagrid862/Thrustq/issues/117) Quick create with `C` | Command menu and keyboard shortcuts | 048 [#105](https://github.com/Hagrid862/Thrustq/issues/105), 020 [#77](https://github.com/Hagrid862/Thrustq/issues/77) | S | agent |
| 061 | [#118](https://github.com/Hagrid862/Thrustq/issues/118) Search by title and ID | Command menu and keyboard shortcuts | 058 [#115](https://github.com/Hagrid862/Thrustq/issues/115), 057 [#114](https://github.com/Hagrid862/Thrustq/issues/114) | M | agent |
| 062 | [#119](https://github.com/Hagrid862/Thrustq/issues/119) Comment mutations | Comments, activity, and notifications | 044 [#101](https://github.com/Hagrid862/Thrustq/issues/101) | S | agent |
| 063 | [#120](https://github.com/Hagrid862/Thrustq/issues/120) Comments in the issue view | Comments, activity, and notifications | 062 [#119](https://github.com/Hagrid862/Thrustq/issues/119), 049 [#106](https://github.com/Hagrid862/Thrustq/issues/106) | M | agent |
| 064 | [#121](https://github.com/Hagrid862/Thrustq/issues/121) New assignment marker | Comments, activity, and notifications | 053 [#110](https://github.com/Hagrid862/Thrustq/issues/110) | M | agent |
| 065 | [#122](https://github.com/Hagrid862/Thrustq/issues/122) Filters panel: status, priority, label, assignee, project | Saved views and advanced filters | 053 [#110](https://github.com/Hagrid862/Thrustq/issues/110), 054 [#111](https://github.com/Hagrid862/Thrustq/issues/111) | L | agent |
| 066 | [#123](https://github.com/Hagrid862/Thrustq/issues/123) Complete the default shortcuts and check the README table | Command menu and keyboard shortcuts | 055 [#112](https://github.com/Hagrid862/Thrustq/issues/112), 060 [#117](https://github.com/Hagrid862/Thrustq/issues/117), 061 [#118](https://github.com/Hagrid862/Thrustq/issues/118), 063 [#120](https://github.com/Hagrid862/Thrustq/issues/120) | S | agent |
| 067 | [#124](https://github.com/Hagrid862/Thrustq/issues/124) Offline and sync states in the UI | MVP | 018 [#75](https://github.com/Hagrid862/Thrustq/issues/75), 063 [#120](https://github.com/Hagrid862/Thrustq/issues/120), 059 [#116](https://github.com/Hagrid862/Thrustq/issues/116) | M | agent |
| 068 | [#125](https://github.com/Hagrid862/Thrustq/issues/125) Activity on the issue _(Should)_ | Comments, activity, and notifications | 063 [#120](https://github.com/Hagrid862/Thrustq/issues/120), 056 [#113](https://github.com/Hagrid862/Thrustq/issues/113) | M | agent |
| 069 | [#126](https://github.com/Hagrid862/Thrustq/issues/126) Sub-issues _(Should)_ | Issues | 049 [#106](https://github.com/Hagrid862/Thrustq/issues/106), 048 [#105](https://github.com/Hagrid862/Thrustq/issues/105) | M | agent |
| 070 | [#127](https://github.com/Hagrid862/Thrustq/issues/127) Copy issue ID, link and prompt _(Should)_ | Issues | 049 [#106](https://github.com/Hagrid862/Thrustq/issues/106) | M | agent |
| 071 | [#128](https://github.com/Hagrid862/Thrustq/issues/128) Saved views: storage and sync _(Should)_ | Saved views and advanced filters | 010 [#67](https://github.com/Hagrid862/Thrustq/issues/67), 065 [#122](https://github.com/Hagrid862/Thrustq/issues/122) | S | agent |
| 072 | [#129](https://github.com/Hagrid862/Thrustq/issues/129) Saved views: save, open, update, delete _(Should)_ | Saved views and advanced filters | 071 [#128](https://github.com/Hagrid862/Thrustq/issues/128) | M | agent |
| 073 | [#130](https://github.com/Hagrid862/Thrustq/issues/130) Archive a project and show project progress _(Should)_ | Teams, projects, and cycles | 036 [#93](https://github.com/Hagrid862/Thrustq/issues/93), 051 [#108](https://github.com/Hagrid862/Thrustq/issues/108) | M | agent |
| 074 | [#131](https://github.com/Hagrid862/Thrustq/issues/131) Full-text search in descriptions and comments _(Should)_ | Command menu and keyboard shortcuts | 061 [#118](https://github.com/Hagrid862/Thrustq/issues/118), 063 [#120](https://github.com/Hagrid862/Thrustq/issues/120) | S | agent |
| 075 | [#132](https://github.com/Hagrid862/Thrustq/issues/132) Narrow screens and phone web _(Should)_ | List and board views | 053 [#110](https://github.com/Hagrid862/Thrustq/issues/110), 049 [#106](https://github.com/Hagrid862/Thrustq/issues/106), 065 [#122](https://github.com/Hagrid862/Thrustq/issues/122), 063 [#120](https://github.com/Hagrid862/Thrustq/issues/120) | M | agent |
| 076 | [#133](https://github.com/Hagrid862/Thrustq/issues/133) Export workspace data _(Should)_ | MVP | 062 [#119](https://github.com/Hagrid862/Thrustq/issues/119), 038 [#95](https://github.com/Hagrid862/Thrustq/issues/95) | M | agent |
| 077 | [#134](https://github.com/Hagrid862/Thrustq/issues/134) Sync hardening: property-based and fault-injection tests | MVP | 056 [#113](https://github.com/Hagrid862/Thrustq/issues/113), 062 [#119](https://github.com/Hagrid862/Thrustq/issues/119), 037 [#94](https://github.com/Hagrid862/Thrustq/issues/94), 064 [#121](https://github.com/Hagrid862/Thrustq/issues/121) | L | agent |
| 078 | [#135](https://github.com/Hagrid862/Thrustq/issues/135) Access leak test suite over every read path | MVP | 061 [#118](https://github.com/Hagrid862/Thrustq/issues/118), 070 [#127](https://github.com/Hagrid862/Thrustq/issues/127), 068 [#125](https://github.com/Hagrid862/Thrustq/issues/125), 071 [#128](https://github.com/Hagrid862/Thrustq/issues/128), 040 [#97](https://github.com/Hagrid862/Thrustq/issues/97) | M | agent |
| 079 | [#136](https://github.com/Hagrid862/Thrustq/issues/136) End-to-end tests: setup, sign-in and onboarding flows | MVP | 042 [#99](https://github.com/Hagrid862/Thrustq/issues/99), 029 [#86](https://github.com/Hagrid862/Thrustq/issues/86), 036 [#93](https://github.com/Hagrid862/Thrustq/issues/93) | M | agent |
| 080 | [#137](https://github.com/Hagrid862/Thrustq/issues/137) End-to-end tests: the issue loop, access loss and offline | MVP | 079 [#136](https://github.com/Hagrid862/Thrustq/issues/136), 067 [#124](https://github.com/Hagrid862/Thrustq/issues/124), 066 [#123](https://github.com/Hagrid862/Thrustq/issues/123), 065 [#122](https://github.com/Hagrid862/Thrustq/issues/122) | M | agent |
| 081 | [#138](https://github.com/Hagrid862/Thrustq/issues/138) Accessibility pass | MVP | 080 [#137](https://github.com/Hagrid862/Thrustq/issues/137), 075 [#132](https://github.com/Hagrid862/Thrustq/issues/132) | M | agent |
| 082 | [#139](https://github.com/Hagrid862/Thrustq/issues/139) Performance budget with 1,000 issues | MVP | 080 [#137](https://github.com/Hagrid862/Thrustq/issues/137) | M | agent |
| 083 | [#140](https://github.com/Hagrid862/Thrustq/issues/140) Security review before release | MVP | 078 [#135](https://github.com/Hagrid862/Thrustq/issues/135), 041 [#98](https://github.com/Hagrid862/Thrustq/issues/98) | M | agent |
| 084 | [#141](https://github.com/Hagrid862/Thrustq/issues/141) Deploy to Railway | MVP | 001 [#58](https://github.com/Hagrid862/Thrustq/issues/58) | M | Nikodem |
| 085 | [#142](https://github.com/Hagrid862/Thrustq/issues/142) Production configuration and smoke test | MVP | 084 [#141](https://github.com/Hagrid862/Thrustq/issues/141), 021 [#78](https://github.com/Hagrid862/Thrustq/issues/78), 039 [#96](https://github.com/Hagrid862/Thrustq/issues/96) | S | agent + Nikodem |
| 086 | [#143](https://github.com/Hagrid862/Thrustq/issues/143) Monitoring, logs and alerts | MVP | 085 [#142](https://github.com/Hagrid862/Thrustq/issues/142) | S | agent + Nikodem |
| 087 | [#144](https://github.com/Hagrid862/Thrustq/issues/144) Database backups and a restore drill | MVP | 084 [#141](https://github.com/Hagrid862/Thrustq/issues/141) | S | agent + Nikodem |
| 088 | [#145](https://github.com/Hagrid862/Thrustq/issues/145) Release checklist and release guide | MVP | 081 [#138](https://github.com/Hagrid862/Thrustq/issues/138), 082 [#139](https://github.com/Hagrid862/Thrustq/issues/139), 083 [#140](https://github.com/Hagrid862/Thrustq/issues/140), 085 [#142](https://github.com/Hagrid862/Thrustq/issues/142), 086 [#143](https://github.com/Hagrid862/Thrustq/issues/143), 087 [#144](https://github.com/Hagrid862/Thrustq/issues/144) | S | agent |
| 089 | [#146](https://github.com/Hagrid862/Thrustq/issues/146) MVP acceptance and dogfooding | MVP | 088 [#145](https://github.com/Hagrid862/Thrustq/issues/145), 076 [#133](https://github.com/Hagrid862/Thrustq/issues/133), 073 [#130](https://github.com/Hagrid862/Thrustq/issues/130), 069 [#126](https://github.com/Hagrid862/Thrustq/issues/126), 072 [#129](https://github.com/Hagrid862/Thrustq/issues/129), 074 [#131](https://github.com/Hagrid862/Thrustq/issues/131) | L | Nikodem |

## Dependency graph

Nodes are sequence numbers with their issue. An arrow points from a blocker to the issue it blocks. Dashed boxes are the parent issues.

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
    s009["009 #66"]
    s010["010 #67"]
    s011["011 #68"]
    s012["012 #69"]
    s013["013 #70"]
    s014["014 #71"]
    s015["015 #72"]
    s016["016 #73"]
    s017["017 #74"]
    s018["018 #75"]
    s019["019 #76"]
  end
  subgraph AUTH["#48 Authentication and workspace invitations"]
    s021["021 #78"]
    s022["022 #79"]
    s023["023 #80"]
    s024["024 #81"]
    s025["025 #82"]
    s026["026 #83"]
    s027["027 #84"]
    s039["039 #96"]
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
    s033["033 #90"]
    s034["034 #91"]
    s035["035 #92"]
    s036["036 #93"]
    s037["037 #94"]
    s038["038 #95"]
    s073["073 #130"]
  end
  subgraph ISS["#50 Issues with statuses, priorities, assignees, and labels"]
    s043["043 #100"]
    s044["044 #101"]
    s045["045 #102"]
    s046["046 #103"]
    s047["047 #104"]
    s048["048 #105"]
    s049["049 #106"]
    s050["050 #107"]
    s056["056 #113"]
    s057["057 #114"]
    s069["069 #126"]
    s070["070 #127"]
  end
  subgraph VIEWS["#51 List and board views"]
    s051["051 #108"]
    s052["052 #109"]
    s053["053 #110"]
    s054["054 #111"]
    s055["055 #112"]
    s075["075 #132"]
  end
  subgraph KBD["#52 Command menu and keyboard shortcuts"]
    s020["020 #77"]
    s058["058 #115"]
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
    s068["068 #125"]
  end
  subgraph FILT["#54 Saved views and advanced filters"]
    s065["065 #122"]
    s071["071 #128"]
    s072["072 #129"]
  end
  subgraph REL["#55 MVP hardening and release"]
    s067["067 #124"]
    s076["076 #133"]
    s077["077 #134"]
    s078["078 #135"]
    s079["079 #136"]
    s080["080 #137"]
    s081["081 #138"]
    s082["082 #139"]
    s083["083 #140"]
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
```

## Needs Nikodem

Every pull request needs his review and merge. These issues need more than that:

| Order | Issue | What |
| --- | --- | --- |
| 001 | [#58](https://github.com/Hagrid862/Thrustq/issues/58) Merge the setup pull requests in order | Review and merge the four PRs. Order: #43, then #44 and #45 (retarget to `dev` first), #42 any time. |
| 021 | [#78](https://github.com/Hagrid862/Thrustq/issues/78) Resend account, sender domain and API key | Account, a domain you own, DNS records and the API key. Steps are in `docs/guides/setup.md` under Email. |
| 084 | [#141](https://github.com/Hagrid862/Thrustq/issues/141) Deploy to Railway | Railway account and billing, GitHub app access, `railway login`, apply the config, generate the domain, merge `dev` into `main`. |
| 085 | [#142](https://github.com/Hagrid862/Thrustq/issues/142) Production configuration and smoke test | Set the secrets and the allowlist in Railway variables (the agent provides the names and generates nothing that leaves your machine). |
| 086 | [#143](https://github.com/Hagrid862/Thrustq/issues/143) Monitoring, logs and alerts | Choose and create the error tracking and uptime accounts, and decide where alerts go. |
| 087 | [#144](https://github.com/Hagrid862/Thrustq/issues/144) Database backups and a restore drill | Turn on backups in Railway and run the restore (it creates a billed temporary service). |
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
