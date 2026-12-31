# Import from GitHub and Linear in the app

> Issue: [#57](https://github.com/Hagrid862/Thrustq/issues/57). Settings, then **Import** (owners only, online only). The code is `apps/api/src/data-import/` and `apps/web/components/import-page.tsx`.

It copies the issues of one GitHub repository, or one Linear team, into one project, in the background. Nothing is written to GitHub or Linear, and running it again only adds what is new. The command-line importers ([GitHub](import-github.md), [Linear](import-linear.md)) stay for what this one does not do, such as many projects at once.

## The steps

1. **Connect.** Pick GitHub or Linear and paste a token. GitHub: a fine-grained token with read access to Issues (and Metadata), or a classic one with `repo` (`public_repo` for public repositories). Linear: a personal API key (Settings → Security & access); read access is enough.
2. **Pick** the repository or team.
3. **Preview.** The source is read in the background; nothing is written yet. The page shows the counts, a few issues, and the mapping. Only the person who connected sees it, as it is read with their token.
4. **Map.**
   - **Project:** where every issue goes.
   - **Statuses:** each state of the source to a status of the project's team. A status of the same name is proposed, else the category that fits.
   - **Labels:** the label of the same name (made if there is none), another label of the workspace, or none.
   - **People:** to a person who can see the project, or unassigned. A person with the same email (Linear) or the same name is proposed.
5. **Import.** It runs in the background with its progress on the page, and goes on when you leave. **Stop import** keeps what is already made.

## What it makes

| Source | Thrustq |
| --- | --- |
| Title and description | Kept, Markdown too. The description starts with `Imported from GitHub #12 · <url>` (the line the command-line importers write) and the facts that have no field: who opened it and when, who closed it, the assignees, and for Linear the state, team, project, cycle and estimate |
| Created date | Kept |
| State | As mapped. GitHub: open, closed as completed, not planned or duplicate |
| Assignee | As mapped; the first assignee on GitHub |
| Priority, estimate, due date (Linear) | Kept. An estimate is kept only when the team of the project uses estimates and the value is on its scale |
| Parents and sub-issues | The parent link, one level: a deeper sub-issue hangs under its top issue, and the description names its ancestors. GitHub: the native parent, else a `Part of #N` line |
| Relations (Linear) | Blocks, related and duplicate, between imported issues |
| Comments | Posted in your name, the first line saying who wrote it and when. Linear threads stay threads |
| Pull requests, attachments, reactions, history | Not imported. Links to them stay in the text |

The import notifies nobody, puts no issue in a cycle by itself, and the imported text mentions nobody. Afterwards they are issues like any other: webhooks get them, reminders about due dates apply, and a team with SLA rules starts their clock at the import.

## Running it again

Every imported issue and comment is remembered by the ID the source gives it (`issue_import_link`), written in the same transaction as the issue. So a second import, a retry after a failure, or an import after **Stop** makes only what is missing. It does **not** update what is there: an issue closed or edited in the source later stays as it was imported. An issue deleted for good here comes back with the next import; a deleted comment does not.

Issues that a command-line importer made are recognized by their first line, when you are their creator, and are not made again. The other way round does not work: do not run a command-line importer over what the app imported.

## Tokens

- The token is checked with the source, then stored only encrypted (AES-256-GCM with a key derived from the server's secret, bound to its import). It is never sent back to the browser.
- It is in no job payload, log line or error message.
- It is removed from the database when the import ends (done, failed or canceled), when a newer one replaces an unfinished one, and by the hourly cleanup when it has waited too long: an hour for a preview nobody starts, a day for a running import.
- A backup taken while an import is open holds the encrypted token, not the token.
- Revoke the token in GitHub or Linear when you are done, or give it an expiry.

## Background jobs

`import.scan` reads the source for the preview; `import.run` reads it again and writes. One import of a workspace runs at a time. A source's rate limit is waited out up to 15 minutes. `import.run` is retried three times and goes on where it stopped; a refused token, a missing repository or a person who is no longer an owner ends the import at once. Up to 10,000 issues and 50,000 comments per import.

## Tests

`apps/api/src/data-import/import.spec.ts` runs the whole flow with real jobs and a real database against fakes of both APIs: no account and no network.
