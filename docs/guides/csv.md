# CSV export and import

> Issue: [#712](https://github.com/Hagrid862/Thrustq/issues/712). The whole workspace as JSON is the [owner's export](workspace-export.md); the importers that read a system's API are for [GitHub](import-github.md), [Linear](import-linear.md) and [Jira](import-jira.md).

Both work in the web app, on the local copy. Offline they work once their code has been loaded (it is fetched at the first use), and an import that makes new labels needs a connection. There is no new API route and no new mutation.

## Export

- A project's header: the **⋯** menu → **Export as CSV**, or `⌘K` → "Export as CSV".
- A saved view's header: the **⋯** menu → **Export as CSV**.
- My issues (each of its tabs), a team's page and a cycle: the **⋯** menu → **Export as CSV**, or `⌘K`. On a phone narrower than 400 px the cycle page's header has no room for the menu: use `⌘K` from the search button.

The file holds the issues the page lists at that moment: its filters and its display options (with "show completed" off, no Done and no Canceled issues), in the order of the list, closed groups included. An issue shown under two labels is one line. "Find in view" does not narrow it, and archived and deleted issues are not in it.

**Who sees what.** The file is made from the person's synced copy, which holds only what they may see ([the permission rule](../architecture/data-model.md#the-permission-rule)). There is no server request that could say more.

| Column | What it holds |
| --- | --- |
| ID | `WEB-42` |
| Title, Description | The text, Markdown as written |
| Status, Priority | The names the app shows (`In Progress`, `No priority`); Status is the category |
| Team status | The team's own name for the status ([statuses](../product/statuses.md)) |
| Assignee | The name, or the email address of a person without one |
| Labels | Names, separated by `, ` |
| Project | The project's name |
| Parent | The ID of the parent issue |
| Due date | `YYYY-MM-DD` |
| SLA due | The deadline of the issue's [SLA](../product/triage.md), a UTC timestamp; empty without one. Not read by the import |
| Estimate | As the team's scale reads (`M`, `5`) |
| Cycle, Milestone | Their names |
| Created, Updated | UTC timestamps |
| Blocks, Blocked by, Related to, Duplicate of | The IDs of the issues this one relates to that way, separated by `, ` |
| Comments | Every comment, each under a line `--- Comment by Ana on 2026-12-01T10:00:00.000Z ---`, a thread's replies (`--- Reply by …`) after its first comment. A line of a comment that looks like one of these has a `\` in front |

Reactions, attached files and the Activity are not in it (the [owner's export](workspace-export.md) has the files). While the app is still loading its first copy, the export waits.

The file is UTF-8 with a byte order mark (so Excel reads accents), every cell quoted, lines ended with CRLF.

**Formula injection.** A spreadsheet runs a cell that starts with `=`, `+`, `-`, `@`, a tab or a return (and the full-width forms) as a formula, and an issue's text is written by anyone in the workspace. Such a cell gets a `'` in front. A spreadsheet set to `;` as its separator also splits inside the quoted text, so the same goes after a `;`, a tab or a line break for `=` and `@`, and for `+` and `-` when a `(`, `|` or `!` follows before the next of those (a Markdown list is left alone). A text that already has `'` before such a character gets one more, so the import takes off exactly what the export added. It does so only in Thrustq's own files (columns `ID` and `Title`); in any other file a leading quote is kept.

## Import

A project's header: **⋯** → **Import CSV**, or `⌘K` → "Import CSV". Any person who sees the project may, as they may create an issue. An archived project takes none.

1. Choose a file: UTF-8 (in Excel, "CSV UTF-8"), separated by `,`, `;` or tabs, the first line naming the columns. Any other encoding is refused.
2. Check which column is what. The columns of Thrustq, Asana and Trello exports are found by name; any file with a title column works.
3. Check what each value of the status column means (offered for up to 30 different values).
4. Read the summary, which says what will be left out, and press **Import**.

| Field | Found by | How it is read |
| --- | --- | --- |
| Title (needed) | Title, Card Name, Name, Summary, Task Name, Subject | Cut at 255 characters. A row without one is skipped |
| Description | Description, Card Description, Notes, Body | Cut at 100,000 characters |
| Status | Status, Section/Column, List Name, State, Section, List | Known names (`Doing`, `Code review`, `Complete`, ...), else what you choose, else Backlog |
| Priority | Priority | Urgent, Highest, P0; High; Medium, Normal; Low, Lowest; else No priority |
| Assignee | Assignee Email, Assignee, Members, Assigned To | By email address, or by a name only one person has, among those who see the project. With several names, the first one found |
| Labels | Labels, Tags, Label | Split at commas, so a label with a comma in its name comes back as two. Existing labels by name (ignoring case); missing ones are made, at most 50, which needs a connection. Trello's `Bug (red)` keeps its colour. An issue gets one label of a [group](../product/labels.md) |
| Due date | Due Date, Due, Due On, Deadline | `2026-05-04`, `May 4, 2026`, `4 May 2026`, `25/12/2026`. A slashed date that could be two days (`3/4/2026`) is left empty |
| Estimate | Estimate, Story Points, Points | A value of the project team's scale, else left empty |
| Parent issue | Parent, Parent task, Parent issue, Parent ID | The other row with that ID or that title. One level: a parent has no parent |

More columns are read without being offered:

| Column | How it is read |
| --- | --- |
| Completed At, Completed | Asana: a date or `yes` makes the issue Done |
| Archived | Trello: the row is skipped |
| Team status | A status of the project's team with that name (ignoring case) sets the issue's status, whatever the Status column says. A name the team doesn't have is counted in the summary, and the Status column decides |
| Created, Created At, Date Created | The issue's creation date. A day without a time is read as its noon (UTC); a date to come as now |
| Comments | The export's format: each comment is made by the person who imports, with `**Ana** commented on 2026-12-01:` above it, replies in their threads. A cell without a heading line is one comment, and a number alone none. At most 2,000 comments a file |
| Blocks, Blocked by, Related to, Duplicate of | Relations between issues of the file, by the `ID` column. A relation to an issue that isn't in the file is left out. At most 1,000 |

Attachments, checklists and start dates are not imported. Assignees and mentioned people are notified as for any new issue. An issue ID written in an imported description or comment relates nothing ([data model](../architecture/data-model.md#issue_relation)): the file's IDs need not be yours, and its relations come from the relation columns.

**A file imported twice.** A row is taken to be an issue of the project already when the title is the same and so is the creation date or the description (with a creation date in the file, two empty descriptions don't count). Such rows are skipped, and the dialog says how many; **Import them again** makes them anyway. A skipped row can still be the parent of a new one, or the other end of its relation; nothing changes between two skipped rows, and their comments are not added.

### Limits

A file of at most **5 MB**, **500 rows** and 100 columns. Split a bigger export into parts, each with the header line. A parent and its sub-issues belong in the same part.

The import is made of ordinary `label.create`, `issue.create`, `comment.create` and `issue_relation.add` mutations ([sync protocol](../architecture/sync-protocol.md)), so the server checks each like one made by hand. New labels are sent first and the issues only once the server has them: if a label is refused (somebody else just made one with that name), no issue is made and pressing Import again uses the existing label. Refused issues are rolled back, with one notice for the import.

## Code

`apps/web/lib/csv/` (`csv.ts`, `comments.ts`, `export-issues.ts`, `import-issues.ts`), `components/project-csv-menu.tsx` and `components/import-csv-dialog.tsx`. The export and import code is loaded when it is asked for, so it is in no page's first load.
