# Thrustq

A simple, elegant issue tracker inspired by [Linear](https://linear.app). Fast, keyboard-first, and out of your way — tracking work should never feel like work.

> **Status:** live at <https://thrustq.hagrido.com>; the two-week acceptance run ([#146](https://github.com/Hagrid862/Thrustq/issues/146)) is still to come. `dev` can be ahead of what is live ([progress](docs/progress-mvp.md)).
>
> **Docs:** [`docs/`](docs/) · **Design:** [Figma file](https://www.figma.com/design/bCBodUacDyUvydVExG1ekZ/Thrustq) (pages: Design system, Components, prototypes)

## Why Thrustq

Most issue trackers grow into configuration mazes: dozens of fields, nested menus, and screens that load slower than the bug takes to fix. Thrustq goes the other way.

- **Simple by default.** One obvious way to do each thing. No setup wizard before your first issue.
- **Fast.** Instant interactions, optimistic updates, no spinners for things that should be immediate.
- **Keyboard-first.** Everything reachable from a command menu and shortcuts; the mouse is optional.
- **Elegant.** Clean typography, generous spacing, dark and light themes, no visual noise.

## Features

### Core

- **Issues** — title, description (Markdown), status, priority, assignee, labels, due date
- **Workflow statuses** — Backlog → Todo → In Progress → In Review → Done / Canceled
- **Priorities** — Urgent, High, Medium, Low, No priority
- **Labels** — colored tags for filtering and grouping
- **Sub-issues & relations** — break work down, mark blockers and duplicates
- **Comments & activity** — discussion and a full record of changes on every issue

### Organizing work

- **Workspaces, teams & projects** — a workspace holds teams, teams hold projects with public or private access; each project has its own prefix for issue IDs (e.g. `WEB-42`) and shows its progress at a glance
- **Cycles** — time-boxed sprints with automatic rollover of unfinished work
- **Views** — list and board layouts, plus saved views for the queries you run daily
- **My issues** — everything assigned to you, across all projects

### Speed & ergonomics

- **Command menu** (`⌘K`) — search issues, jump anywhere, run any action
- **Quick create** (`C`) — create an issue from anywhere in under three seconds
- **Inline editing** — change status, assignee, priority, or labels without opening the issue
- **Copy prompt** — copy an issue as a Markdown prompt for an AI coding agent, with only what you can see
- **Fast search & filters** — combine status, assignee, label, priority, and project
- **Notifications** — a clear marker for new assignments, an inbox with comments, mentions and status changes, and an email digest

## Keyboard shortcuts

| Shortcut               | Action                                                | Where                         |
| ---------------------- | ----------------------------------------------------- | ----------------------------- |
| `⌘K`                   | Open command menu                                     | Anywhere                      |
| `C`                    | Create issue                                          | Anywhere                      |
| `/`                    | Search issues                                         | Anywhere                      |
| `⌘F`                   | Find in view                                          | Anywhere                      |
| `⇧V`                   | Display options                                       | Anywhere                      |
| `⌘\`                   | Toggle sidebar                                        | Anywhere                      |
| `?`                    | Keyboard shortcuts                                    | Anywhere                      |
| `G` then `I`           | Go to Inbox                                           | Anywhere                      |
| `G` then `M`           | Go to My issues                                       | Anywhere                      |
| `G` then `T`           | Go to Triage                                          | Anywhere                      |
| `G` then `V`           | Go to current cycle                                   | Anywhere                      |
| `G` then `C`           | Go to cycles                                          | Anywhere                      |
| `G` then `S`           | Go to settings                                        | Anywhere                      |
| `O` then `I`           | Open issue…                                           | Anywhere                      |
| `O` then `P`           | Open project…                                         | Anywhere                      |
| `O` then `T`           | Open team…                                            | Anywhere                      |
| `O` then `V`           | Open view…                                            | Anywhere                      |
| `O` then `F`           | Open favorite…                                        | Anywhere                      |
| `O` then `W`           | Switch workspace…                                     | Anywhere                      |
| `Esc`                  | Close / go back                                       | Anywhere                      |
| `J` / `↓`              | Move down                                             | In a list                     |
| `K` / `↑`              | Move up                                               | In a list                     |
| `Enter`                | Open issue                                            | In a list                     |
| `X`                    | Select or deselect issue                              | In a list                     |
| `⇧J`                   | Extend selection down                                 | In a list                     |
| `⇧K`                   | Extend selection up                                   | In a list                     |
| `⌘A`                   | Select all issues                                     | In a list                     |
| `Space`                | Peek at issue                                         | In a list                     |
| `U`                    | Mark notification as read or unread                   | In a list                     |
| `H`                    | Snooze notification                                   | In a list                     |
| `Backspace` / `Delete` | Delete notification                                   | In a list                     |
| `E`                    | Archive notification or move it back                  | In a list                     |
| `⇧U`                   | Mark all notifications as read                        | In a list                     |
| `↓` / `J`              | Move down                                             | On the board                  |
| `↑` / `K`              | Move up                                               | On the board                  |
| `←`                    | Move left                                             | On the board                  |
| `→`                    | Move right                                            | On the board                  |
| `Enter`                | Open issue                                            | On the board                  |
| `X`                    | Select or deselect issue                              | On the board                  |
| `⇧J`                   | Extend selection down                                 | On the board                  |
| `⇧K`                   | Extend selection up                                   | On the board                  |
| `⌘A`                   | Select all issues                                     | On the board                  |
| `Space`                | Pick up or drop card                                  | On the board                  |
| `S`                    | Set status                                            | On the selected or open issue |
| `P`                    | Set priority                                          | On the selected or open issue |
| `A`                    | Assign to…                                            | On the selected or open issue |
| `I`                    | Assign to me                                          | On the selected or open issue |
| `L`                    | Add labels                                            | On the selected or open issue |
| `⇧E`                   | Set estimate…                                         | On the selected or open issue |
| `⇧D`                   | Set due date…                                         | On the selected or open issue |
| `⇧C`                   | Add to cycle…                                         | On the selected or open issue |
| `⇧H`                   | Remind me…                                            | On the selected or open issue |
| `⌘⇧.`                  | Copy git branch name                                  | On the selected or open issue |
| `J`                    | Next issue (on an issue’s page)                       | On the selected or open issue |
| `K`                    | Previous issue (on an issue’s page)                   | On the selected or open issue |
| `⌘Enter`               | Submit (also posts a comment and saves a description) | In a dialog                   |
| `Enter`                | Create issue from quick create                        | In a dialog                   |
| `⇧Enter`               | Add details in quick create                           | In a dialog                   |
| `Tab`                  | Switch project in quick create                        | In a dialog                   |
| `⌘B`                   | Bold                                                  | In the Markdown editor        |
| `⌘I`                   | Italic                                                | In the Markdown editor        |
| `⌘E`                   | Code                                                  | In the Markdown editor        |
| `⌘⇧X`                  | Strikethrough                                         | In the Markdown editor        |
| `⌘]`                   | Indent                                                | In the Markdown editor        |
| `⌘[`                   | Outdent                                               | In the Markdown editor        |

On Windows and Linux `⌘` is `Ctrl`. Single letters never fire while you type in a field. This table is generated from the shortcut registry (`apps/web/lib/shortcuts/definitions.ts`) and a test fails when they differ; `UPDATE_SHORTCUT_README=1 pnpm --filter @thrustq/web exec vitest run lib/shortcuts/definitions` rewrites it.

_Shortcuts are the intended defaults and may change as the app takes shape._

## Design principles

1. **Speed is a feature.** If an action feels slow, it's a bug.
2. **Fewer decisions.** Sensible defaults over endless settings.
3. **Consistency.** The same pattern for the same problem, everywhere.
4. **Calm UI.** Information when you need it, quiet when you don't.

## Roadmap

- [x] Issues with statuses, priorities, assignees, and labels
- [x] List and board views
- [x] Command menu and keyboard shortcuts
- [x] Teams, projects, and cycles
- [x] Comments, activity, and notifications
- [x] Saved views and advanced filters
- [x] Authentication and workspace invitations
- [x] API and webhooks
- [x] Import from Linear / GitHub Issues / Jira

## Getting started

You need Node.js 26, pnpm and Docker.

```bash
pnpm install
cp .env.example .env
docker compose up -d --wait
set -a; source .env; set +a
pnpm --filter @thrustq/api migrate
pnpm dev
```

Open <http://localhost:3000>. Details, CI and deployment are in the [setup guide](docs/guides/setup.md).

## Contributing

Ideas and bug reports are welcome — open an issue. The maintainers plan their own work in Thrustq itself from the switch date ([how work is tracked](docs/guides/setup.md#how-work-is-tracked)); GitHub keeps the code, pull requests and CI. If you'd like to contribute code, please start a discussion first so we can agree on the approach before you invest time.

## License

To be decided.
