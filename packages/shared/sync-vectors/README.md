# Sync test vectors

Shared test cases for the [sync protocol](../../../docs/architecture/sync-protocol.md#test-vectors). The server tests run them against the API; the web client runs them against its own sync engine, and the later Swift client will do the same. Same files everywhere, so the implementations can't drift apart (ADR 0002, Testing).

Each file is plain JSON. Its shape is `syncVectorSchema` in [`src/sync/vectors.ts`](../src/sync/vectors.ts), and `checkSyncVector` checks that its steps fit together. A unit test runs both on every file here. TypeScript code reads them as `@thrustq/shared/sync-vectors/<name>.json`.

| File                                       | Case                                                                                                                                                                                  |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `1-first-sync.json`                        | First sync: Ben gets the public project, never the private one (spike case 1)                                                                                                         |
| `2-offline-change.json`                    | A queued change is applied once; sending it again changes nothing (spike case 2)                                                                                                      |
| `3-removed-from-private.json`              | Removal purges rows, references and queued mutations (spike case 3)                                                                                                                   |
| `4-moved-into-private.json`                | An issue moved into a private project disappears with its Activity (spike case 4)                                                                                                     |
| `5-concurrent-status.json`                 | Concurrent status changes: the later one wins, both are in Activity (spike case 5)                                                                                                    |
| `6-offline-create.json`                    | Offline issue creation: `WEB-?` until the push numbers it, applied once (#100)                                                                                                        |
| `7-concurrent-fields.json`                 | Different fields both win; a stale description is rejected, nothing overwritten (#101)                                                                                                |
| `8-comments.json`                          | Only the author edits; a delete wins over a later edit; a repeated delete is a no-op (#119)                                                                                           |
| `9-sub-issues.json`                        | One level, one project: a cycle and another project are rejected, a move clears sub-issues (#202)                                                                                     |
| `10-saved-views.json`                      | Personal saved views: only the owner receives them, a view of a lost project keeps working (#128)                                                                                     |
| `11-assignment-markers.json`               | The "new" marker: only the assignee gets it, seen once, gone with the assignment (#196)                                                                                               |
| `12-labels-and-titles.json`                | A new label needs a free name; add and remove label are no-ops when there is nothing to do; titles are stored trimmed (#102, #101)                                                    |
| `13-teams.json`                            | An owner creates and renames teams and changes who is in them; a member may not; joining bootstraps, leaving purges (#90)                                                             |
| `14-projects.json`                         | Create, rename, archive, open and close projects, and who is in a private one; the Triage project stays public and open (#93, #204)                                                   |
| `15-workspace-members.json`                | Rename the workspace, roles and removals: the last owner stays, a removed person's assignments are cleared and their pull is refused (#95, #96)                                       |
| `16-comment-edit.json`                     | The author edits a comment; the same text again changes nothing; nobody else may (#119)                                                                                               |
| `17-saved-view-filters-v2.json`            | Saved view filters v2: match any or all and negation are stored as sent, an MVP view keeps its shape until it is updated (#420)                                                       |
| `18-cycles.json`                           | An owner turns cycles on, shortens the length and turns them off; a member may not; only the team gets the cycle rows (#419)                                                          |
| `19-relations.json`                        | Relations: stored once for both sides, no-ops, concurrent adds, removal, and a person who loses access to one side (#424)                                                             |
| `20-issue-cycles.json`                     | Put an issue in a cycle, concurrent sets, clear it; a cycle of another team is refused; a move to another team clears the cycle (#421)                                                |
| `21-notifications.json`                    | Notifications: only the person's own rows, read and unread, subscribe and unsubscribe, switches, and the rows of an issue they lose (#431)                                            |
| `22-notification-mark-all-read.json`       | Mark all as read leaves the rows the Inbox hides (in-app off) unread, on the client and the server, until the switch is on (#491)                                                     |
| `23-shared-views.json`                     | A saved view shared with its team: share, unshare, leaving the team purges, a person outside the team or the project never receives it (#444)                                         |
| `24-group-collapse.json`                   | Collapsed list groups: only the person's own rows, two browsers keep both groups, the same value is a no-op, the person is never an argument (#449)                                   |
| `25-display-name.json`                     | A person sets and changes their own display name and everyone in the workspace receives it; the same name is a no-op, nobody sets another's (#585)                                    |
| `26-saved-view-display.json`               | Saved view display options: set with a view while offline, delivered to its owner, cleared with null, nobody else's (#694)                                                            |
| `27-project-overview.json`                 | A project's overview, milestones and updates, an issue's milestone, and only an owner brings an archived project back (#696)                                                          |
| `28-threads-and-reactions.json`            | Threads and reactions: one level of replies, resolve and reopen, reactions from two people, a deleted first comment (#695)                                                            |
| `29-leave-workspace.json`                  | A member leaves and their next pull is refused; the only owner can't leave (#700)                                                                                                     |
| `30-delete-workspace.json`                 | An owner schedules the deletion with the name typed, everyone gets the date, and takes it back; a member may not (#700)                                                               |
| `31-favorites.json`                        | Favorites: only the person's own rows, added at the end, reordered and removed offline; a target they cannot see is refused (#699)                                                    |
| `32-saved-view-nested-filters.json`        | Saved view filters v3: groups, a date range and the new fields are stored as sent; a v2 filter stays version 2 (#706)                                                                 |
| `33-issue-lifecycle.json`                  | Archive and unarchive, delete and restore: what leaves the local copy and what comes back, the sub-issue on its own, the team's auto settings (#697)                                  |
| `34-label-management.json`                 | Label groups, edits, merge and delete: one label of a group per issue, and what reaches the local copy (#697)                                                                         |
| `35-cycle-parity.json`                     | A cooldown, a description, dates set by hand, auto-add of a started issue and ending a cycle early; a member may not (#705)                                                           |
| `36-estimates.json`                        | A team turns estimates on and off; setting, creating with and clearing an estimate; turned off, estimates are kept (#702)                                                             |
| `37-issue-templates.json`                  | Issue templates: a member receives the workspace and team ones, never one in a project they can't see; used offline; a move takes it back (#703)                                      |
| `38-inbox-actions.json`                    | Snooze a notification, delete one and the read ones, set and remove a reminder, all offline (#704)                                                                                    |
| `39-team-statuses.json`                    | A team's own statuses: added, renamed, reordered and deleted by an owner; refused names, the last of a category and a member; an issue put on one, by id and by category alone (#714) |
| `40-initiatives.json`                      | Initiatives: created, changed and deleted, updates posted, edited and deleted; a person gets only the links to projects they see (#709)                                               |
| `41-roles-and-public-teams.json`           | A public team reaches a member who is not in it; join and leave; a sub-team stays hidden; a guest receives only their team, and starts over when who they know changes (#715)         |
| `42-triage-sla.json`                       | Triage and SLA: who starts in triage, snooze and the comment that ends it, accept, mark as duplicate, and SLA times a client works out offline (#708)                                 |
| `43-documents.json`                        | Documents: comments and reactions offline, a stale edit refused, a tree moved into a private project and back, deleted and restored (#710)                                            |
| `44-planning-gaps.json`                    | A milestone description, comments and reactions on a project update, an issue created with a milestone that is kept or dropped, the time it was done (#775)                           |
| `45-dashboards.json`                       | Shared dashboards: built offline, shared with a team, unshared, leaving the team purges, a person outside the team never receives it, only the creator changes it (#777)              |
| `46-initiative-following.json`             | Sub-initiatives and following: subscribe and unsubscribe, an update reaches only who follows, a deleted parent moves its sub-initiatives up (#810)                                    |
| `47-document-templates-and-following.json` | Document templates, following a document: a comment reaches who follows and not who unsubscribed, a deleted document takes its rows (#810)                                            |
| `48-inbox-archive.json`                    | Archive one notification and the read ones, offline; marked unread again, one leaves the archive                                                                                      |

## Format

```json
{
  "format": 1,
  "protocol_version": 1,
  "name": "2-offline-change",
  "title": "Offline status change: queued, applied once, the duplicate send changes nothing",
  "source": "Spike case 2",
  "actors": { "ana": { "user_id": "…00a1", "client_id": "…c1a1" } },
  "clients": ["ana"],
  "seed": { "workspace": [{ "id": "…0001", "name": "Acme", "…": "…" }], "issue": ["…"] },
  "server_values": ["0193b000-0000-7000-8000-000000000001"],
  "steps": [{ "do": "pull", "actor": "ana", "request": {}, "response": { "status": 200, "body": {} } }]
}
```

| Key                | Meaning                                                                                                                                                  |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `format`           | The version of this format, `1`                                                                                                                          |
| `protocol_version` | The protocol version the vector tests                                                                                                                    |
| `name`             | The file name without `.json`                                                                                                                            |
| `today`            | Optional. The day the server runner pretends it is (`YYYY-MM-DD`, UTC), for a vector whose answers depend on the date (cycles). Client runners ignore it |
| `actors`           | The people: the user each one signs in as, and the `client_id` of their device                                                                           |
| `clients`          | The actors whose device a client runner simulates. Other actors only act on the server (Nora moving an issue)                                            |
| `seed`             | The server's rows before the first step, by entity, in [wire form](../../../docs/architecture/sync-protocol.md#rows-on-the-wire). Exactly one workspace  |
| `server_values`    | IDs in expected responses that the server makes (an Activity entry, an alias). See [comparing](#comparing-responses)                                     |
| `steps`            | In order. Each has `do` and an optional `note`                                                                                                           |

Steps:

| `do`            | Fields                                            | Server runner                                                                                                                                     | Client runner                                                                                                                                                                                                                                             |
| --------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pull`          | `actor`, `request`, `response`                    | Sends `request` as `actor`, compares the answer with `response`                                                                                   | Makes the actor's client pull now. Its request must equal `request`; it gets `response`                                                                                                                                                                   |
| `push`          | `actor`, `request`, `response`, `retry?`          | Same, for push                                                                                                                                    | Same, for push. Skipped when `retry` is `true`: see [retries](#retries)                                                                                                                                                                                   |
| `act`           | `actor`, `mutation`                               | Skipped                                                                                                                                           | The person makes a change: the client queues this envelope and applies it to its view                                                                                                                                                                     |
| `expect_client` | `actor`, `view?`, `absent?`, `lacks?`, `pending?` | Skipped                                                                                                                                           | `view`: rows the screen shows (the confirmed copy with the queue replayed), compared on the listed columns. `absent`: IDs not in the view. `lacks`: strings found nowhere in the local database, queue included. `pending`: queue entries not yet applied |
| `expect_server` | `rows?`, `absent?`, `count?`                      | `rows`: rows in the tables, compared on the listed columns. `absent`: IDs not in the tables. `count`: number of rows of `entity` matching `where` | Skipped                                                                                                                                                                                                                                                   |

`response` is `{ "status": 200, "body": … }` with a pull or push response, or another status with the API's error body.

### Retries

`"retry": true` marks a push sent again because its response was lost. It repeats the `request` of that actor's push before it, and expects the same `response`: the server stored the results and runs nothing again. `checkSyncVector` refuses a retry that differs, apart from `message` and `requestId`. It also refuses a retry of a push whose response has an `error` result: an `error` is not stored, so sending that mutation again runs it for the first time and may answer differently. Write that as a plain push with the answer it gets then.

### Seeding

The runner inserts the seed directly, without change log entries, then starts the steps. Columns the wire doesn't carry get these values: `user.created_at` and `updated_at` the workspace's `created_at`; `project.next_issue_number` one more than the highest `issue_alias.number` in the project; `workspace_counter.last_seq` `0`. A seeded team has the `team_status` rows the seed lists and no others: the server's default statuses for a new team are off while seeding.

### Comparing responses

- **Cursors** are opaque, so a vector names them (`"ana-1"`). A name in a response binds to the cursor the server actually answered; a request with that name sends the bound cursor. Several names may bind to the same cursor.
- **Server values**: each ID listed in `server_values` stands for whatever ID the server made. It binds at its first appearance in a response; later appearances must be the same ID, and two listed IDs never bind to the same one.
- **Timestamps** that appear in the seed compare exactly. Any other timestamp in an expected response stands for "a timestamp the server wrote" and matches any valid one. The same holds for the rows of an `expect_client` `view`, where it stands for a time the client wrote (the moment a marker was marked as seen).
- `changes`, `purge` and `bootstrap` lists compare as sets: each `(entity, id)` appears at most once, and the spec's order is only for readability. `results` compare in order.
- `message` and `requestId` are not compared; they are for logs. Of `details.issues`, only the `path`s are compared.

A client runner feeds the responses exactly as written. Client runners don't need a server.

## Adding a vector

Write the file, run `pnpm --filter @thrustq/shared test`, and fix what `checkSyncVector` reports. Reuse the cast of the [spec examples](../../../docs/architecture/sync-protocol.md#conventions): IDs start with `01939000-0000-7000-8000-`, mutation IDs with `0193a000-`, and server-made IDs with `0193b000-`.

## Coverage

Every mutation of `mutationRegistry` has a vector in which it is **applied** (a rejection alone doesn't show it working). `appliedMutations` in [`src/sync/vectors.ts`](../src/sync/vectors.ts) lists them, and a unit test fails when a mutation of the registry is missing from it: a new mutation brings its vector, and the server and every client run it. Add the mutation to a vector that fits, or write a new one, in the same pull request.

### Recording a vector

A vector's answers are what the server says, so write the steps and let the real API fill in the answers with `apps/api/src/sync/record-vector.spec.ts`: give it the vector without the answers (`response: null`; no `held` in pull requests, which it fills in as the client's engine would send it; a pull names an earlier cursor as `<actor>-<n>`) and it writes the finished file:

```bash
RECORD_VECTOR_IN=steps.json RECORD_VECTOR_OUT=packages/shared/sync-vectors/17-name.json \
  pnpm --filter @thrustq/api test src/sync/record-vector.spec.ts
```

It names the IDs the server makes (`server_values`) and the cursors, writes the time of rows the server made as one fixed time, and fills in the `id` of `expect_client` rows that name a server-made ID. Then **read every answer against [the protocol](../../../docs/architecture/sync-protocol.md) before keeping it**: a recorded answer is a claim about the protocol, not a snapshot of the code. Check it with `pnpm --filter @thrustq/shared test`, the API's `push-vectors.spec.ts` and the web client's `lib/sync/vectors.test.ts`.

Two things a vector written for a client has to respect: the client queues the arguments **as the shared schema parses them** (a title is already trimmed), so the request of a client's push has to be the parsed one; show what the server does with untrimmed text from an actor that is not in `clients`. And a client sends every pending entry in one request, so a client's push step has to name all of its `act`s since its last push.
