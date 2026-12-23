# 0002. Offline and sync model

> Issue: [#12 Decide on offline and sync model](https://github.com/Hagrid862/Thrustq/issues/12) · Parent: [#3 Cross-platform strategy](https://github.com/Hagrid862/Thrustq/issues/3) · Builds on: [ADR 0001](0001-native-apps-approach.md)
>
> **Status:** Accepted · **Date:** 2026-12-06, engine decided 2026-12-07
>
> **Accepted:** the model: what works offline, conflict rules, the access-loss guarantee, IDs, upgrades, polling, sign-out purge, staged plan and testing.
> **Engine:** our own small protocol, decided by the [spike result](#addendum-spike-result-2026-12-07). Where the text below still says the engine is open, the addendum replaces it.

## Context

Decided elsewhere, and binding here:

- **D11:** a local copy with a sync queue. The app keeps working through short connection drops. Full long-term offline is later.
- **ADR 0001:** our own small protocol **or** an engine with JS **and** Swift SDKs. JS-only engines are ruled out. Next.js is a UI client only. The backend is the only place for business logic and permission checks. Client-generated UUID v7 IDs; the server assigns `WEB-42` numbers.
- **Access:** the permission rule and D9 (losing access → unassigned, local data dropped). **A private project leaking through sync is the worst possible bug** (success criterion 2).
- **IDs:** D4 and D15 (project prefixes, new ID on move, old IDs redirect through aliases).
- **People:** a solo hobbyist, a few hours a week, a lot of the code written by AI agents. Database leaning PostgreSQL. Backend NestJS or ASP.NET, decided in ADR 0003 ([NestJS and PostgreSQL](0003-backend-and-database.md)).
- **Product:** desktop web at launch, no live co-editing. Seeing other people's changes on refresh or by polling is enough for the MVP.
- **Scale:** small workspaces (success criterion 7: 1,000+ issues). Everything one person can see fits easily on their device.

## Decision drivers

1. **No leaks.** Access rules enforced on the server, for reads and writes, with tests that prove it.
2. **Instant UI.** Every core action is optimistic and never waits for the network (success criteria 6, 7).
3. **No data loss** through refreshes, closed tabs and flaky connections (success criterion 9).
4. **A Swift client is possible later** without a rewrite (ADR 0001).
5. **Solo-sized.** Few moving parts, cheap hosting, mainstream code AI agents write well.
6. **Works with NestJS or ASP.NET** and with a plain managed PostgreSQL.

## What must work offline in the MVP

This confirms user-flows assumption A1 with two adjustments (marked **changed**).

| Works offline (queued) | Needs a connection |
| --- | --- |
| Create issue (UUID v7, shown as `WEB-?` until synced) | Move issue to another project (new ID assigned by the server, D4) |
| Edit title, description, status, priority, assignee, labels | Invitations (send, revoke, accept) |
| Add, edit, delete own comments | Create, rename teams and projects; access and member changes; roles; project overview, milestones, project updates and unarchive |
| Mark "new" markers as seen | **Changed:** create a new label (avoids two people creating the same label offline). Applying existing labels works offline. |
| **Changed:** search and filters. The local copy holds everything you can see, so search works offline too. | Sign-in, and anything for a workspace you haven't loaded yet |

Assumption A2 (rejected changes roll back with a toast naming the issue) is confirmed. Details in [Conflicts](#conflicts).

User flows are updated to match: F8 (creating a label needs a connection) and F17 (search works offline). F14 already required a connection.

## Options considered

| Option | Swift client | Postgres fit | Private projects enforced by | Hosting | License | Maturity | Solo effort | AI-friendly |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **A. Own small protocol** (pull since cursor, push mutation queue) | Ours: small, same spec | Any Postgres, no extensions | Our backend, one query per pull | No extra service | Ours | Proven pattern (Replicache-style), our code is new | ●●○ we write sync | ●●● plain REST + SQL |
| B. PowerSync | **Official, stable** (macOS 12+, iOS 15+) | Needs logical replication | Sync Streams config (a second place for read rules) + our backend for writes | +1 service + bucket storage | Service: Apache 2.0 on GitHub (legal page still says FSL) | GA | ●●○ less sync code, more infra | ●●○ |
| C. ElectricSQL | **Not confirmed** official; community Swift client; plain HTTP API | Needs logical replication | Shapes (per-table `where`) behind an auth proxy; membership-based shapes are hard | +1 service | Apache 2.0 | Read path only, writes are ours | ●○○ we still write the write path and the access proxy | ●●○ |
| D. Zero | **None** (TypeScript-first) | Logical replication | Zero permissions | +1 service | Open source | 1.0 (2026) | — | — |
| E. Replicache | **None** (JS only) | Any | Our backend | — | Open source, **maintenance mode** | Stable, but no new work | — | — |
| F. TanStack Query optimistic updates + persisted cache | Nothing to share | Any | Our API | None | MIT | Stable | ●●● at first, rewrite later | ●●● |

**D and E are ruled out** (JS-only). Replicache's push/pull design is the template for option A.

### A. Own small protocol (recommended)

How it works (spec lives next to the API contract, ADR 0001 rule 3):

- **Change log.** Every write inserts a row into `change` in the same transaction: `seq`, entity type, entity ID, operation (`upsert` / `delete`), and the **project** it belongs to (or team / workspace for non-project entities).
- **Ordering.** `seq` comes from a **per-workspace counter row** locked in the write transaction, not from a Postgres sequence. Sequence values can become visible out of order across concurrent transactions, which would let a client skip a change. A lock per workspace is fine at our scale.
- **Pull.** `GET /sync/pull?cursor=N` returns changes after `N`, **filtered by the user's visible projects at pull time**, the current rows for them, and a new cursor. The client also sends the project IDs it currently holds. The server answers with `purge: [...]` (projects no longer visible) and `bootstrap: [...]` (newly visible projects, sent as a full snapshot).
- **Push.** `POST /sync/push` takes an ordered batch of **named mutations** (`issue.create`, `issue.set_status`, `issue.add_label`, `comment.edit`, …). Each has a `mutation_id` (UUID v7), `client_id`, and arguments. Each runs in its own transaction, with permission checks and validation. It's **idempotent**: `(client_id, mutation_id)` is stored with its result, so a retry returns the stored result instead of applying twice.
- **Client.** It applies mutations optimistically to the local copy and keeps them in a persisted queue. After each pull it rebuilds: the server state, plus the pending mutations replayed on top (rebase). Rejected mutations are dropped and rolled back with a toast.
- **Reset.** If the cursor is older than the retained log, or the client is too old, the server answers `reset` and the client re-downloads everything it can see. Cheap at our size.

Why: one place for read and write rules (the backend), no extra service, no Postgres extensions, works the same with NestJS or ASP.NET, and a Swift client is the same small spec. Cost: we write and test the sync code ourselves. The pattern is well known (it's Replicache's), so AI agents have plenty of prior art.

### B. PowerSync (the fallback)

- The strongest engine option: official JS (SQLite in the browser over IndexedDB or OPFS) and Swift SDKs, partial sync with Sync Streams, a write path that uploads to **our** backend.
- Costs for us:
  - One more service plus its storage.
  - Postgres with logical replication (not every cheap host allows it).
  - JWT auth for the sync service (the token path from ADR 0001 rule 5 must exist from day one).
  - **Read permissions written twice:** once in Sync Streams, once in the backend. That's exactly the kind of split where a private-project leak hides.
  - SQLite WASM in the browser adds bundle size and OPFS quirks (Safari, private browsing).
- If option A turns out too costly, B is the switch: named mutations and the backend's write checks stay the same. Only the read path and the client store change.

### C. ElectricSQL

- A read-path sync (shapes over HTTP). Writes still go through our API.
- No confirmed official Swift client. Membership-based private projects need shapes per project plus an auth proxy that validates every shape request. In practice we'd build half of option A anyway, plus run Electric.

### F. Plain optimistic updates with a persisted query cache

- Fast to start, but a persisted query cache isn't a real local copy: lists are cached per query, not per entity. Purging a lost project means hunting through cached queries. Offline creates and comments need their own outbox. It doesn't meet D11 cleanly, and it would be rewritten for a Swift client anyway.
- **Not recommended as the model.** On the web, TanStack DB's offline transactions (persistent outbox, idempotency keys) are a candidate *implementation* of option A's client queue. TanStack DB was at 1.0 RC (not yet stable) in this research, so it's decided during implementation.

## Decision

**Accepted: the sync model.** Server-authoritative named mutations, a persisted client queue, a full local copy of everything the user can see, cursor-based pull filtered by access, and the rules below. These hold whichever engine wins.

**Open: the engine.** Our own small protocol (option A) or PowerSync (option B), decided by the [spike](#spike-own-protocol-vs-powersync). **Default: option A** if the spike isn't done or is inconclusive. Everything below is written so it works with both. Where the engines differ, it's marked.

### Client storage

| Client | Store | Why |
| --- | --- | --- |
| Web (MVP, option A) | **IndexedDB** through a mainstream wrapper (e.g. Dexie): entity tables, the mutation queue, the cursor. In-memory indexes for instant lists and search. | No WASM, no COOP/COEP headers, works in every browser we target, well known to AI agents. Our data is small. |
| Web (if B is chosen) | PowerSync's SQLite WASM (IndexedDB or OPFS VFS) | Comes with the SDK. |
| Swift (later) | **SQLite** (e.g. GRDB), same tables as the protocol | SQL mirrors the change log, predictable, fits SwiftUI observation. Or PowerSync's SDK if B is chosen. |

### Conflicts

The server is the clock. Mutations are applied in the order they arrive. **Mutations carry intent, not rows**, so most concurrent edits don't conflict at all.

| Data | Rule | What the user sees |
| --- | --- | --- |
| Status, priority, assignee, title | **Per-field last write wins.** Each mutation touches only its field. | Their change shows instantly. If someone else's later change wins, it appears on the next pull. Both are in Activity. |
| Labels | **Add / remove operations**, not "replace the set". Concurrent changes merge. | Nothing special. |
| Description | **Detect, don't overwrite.** The mutation carries the version it was based on. If the server version changed meanwhile, the mutation is rejected and the user's text is kept as a local draft. | "Ana changed this description while you were editing. Your version is kept as a draft." with Compare / Use mine / Discard. |
| Comments | Append-only. Only the author edits or deletes. Delete wins over a later edit (the edit is rejected). | An edit to a deleted comment: toast "This comment was deleted." |
| Assignee without access | Server rejects (permission rule, D9). | Rolled back with a toast. |
| Edit to a moved issue | Mutations target the UUID, so they still apply after a move. If the editor can't see the new project, they're rejected. | Usually nothing. Otherwise, a toast and the issue disappears (purge). |
| Ordering and dependencies | Per-client FIFO. A rejected mutation doesn't block the queue, except mutations that depend on it (e.g. a comment on an issue whose creation was rejected) are rejected too. | One toast per issue, not per mutation. |

### Access loss: the guarantee

**Guarantee:** a pull response never contains a row, an Activity entry, an alias or a count from a project the user can't see **at the moment of the pull**. After any pull, the local copy contains nothing the user can't see.

How:
1. **One visibility query** (the permission rule) used by every read path: pull, bootstrap, search API, alias resolution, Activity.
2. **Purge on every pull.** Projects no longer visible are listed in `purge`. The client deletes their rows **and** their pending mutations (dropped with a notice, F15).
3. **Sign-out always deletes the whole local database** (owner decision), as does removal from the workspace. The queue is flushed first if online; otherwise unsent changes are lost, and the sign-out dialog says so.
4. **Writes re-checked.** A queued mutation from someone who lost access is rejected, even if it was valid when queued.
5. **Activity redaction.** Activity that mentions another project the viewer can't see is redacted: "Moved from another project", not "Moved from SECRET-12".
6. **Reset on doubt.** Any server-side inconsistency answers `reset`, never a partial guess.

Tests that prove it are in [Testing](#testing).

### IDs

- **New issue offline:** the client creates the UUID v7. The UI shows `WEB-?` (pending) and the issue opens at a UUID-based URL. That URL redirects to the canonical `/{workspace}/issue/WEB-42` once the number exists.
- **Numbers:** assigned by the server in the push transaction, from a per-project counter row. Returned in the mutation result and the change log. Never reused.
- **Aliases:** an `issue_alias` row (prefix, number → issue UUID) is written on every move. Aliases are synced with their issue, so old IDs work in offline search too, but only for issues the user can see.
- **Moves** are online-only, because they assign a new number.

### Schema migrations and client versions

- **Server:** migrations via `drizzle-kit` ([ADR 0003](0003-backend-and-database.md)), always **expand, then contract**: add new columns and tables first, remove old ones only after no supported client uses them.
- **Protocol version** in every sync request. The server supports the current and the previous version (needed once App Store clients lag behind). Too old → `upgrade_required`: the web reloads, native shows "Update Thrustq".
- **Mutation names are versioned** (`issue.set_status` stays stable; a changed meaning gets a new name). The server keeps old handlers for one protocol version, so queued mutations survive an app update.
- **Local schema version** in the client store. On a mismatch: flush the queue if online, then drop the local copy and re-download. Simple, and cheap at our size.

### Seeing other people's changes

- **MVP:** pull on focus, after each push, and every ~30 seconds while the tab is visible. Costs one small request per open tab per 30 s. Nothing to host.
- **Real time later:** a "poke" over Server-Sent Events or WebSocket that only says "pull now". The pull endpoint doesn't change. The cost is long-lived connections, plus a fan-out channel (Postgres `LISTEN/NOTIFY` on one instance, Redis or similar when there are several), plus hosts that allow long connections. Probably a few hours of work, plus a bit of hosting cost.

## Staged plan

| Stage | What ships | Success criteria it serves |
| --- | --- | --- |
| **Spike** (before stage 0) | Own protocol vs PowerSync, see below. Picks the engine. | — |
| **0. Day one** (before features) | Change log and per-workspace counter, idempotent named mutations, visibility query, protocol spec, test vectors. Can't be backfilled. | 2, 9 |
| **1. MVP** | IndexedDB local copy of everything visible, optimistic mutations, persisted queue, pull (focus, after push, 30 s polling), purge and bootstrap, `WEB-?` pending IDs, aliases, description conflict drafts, offline table above. | 2, 5, 6, 7, 8, 9 |
| 2. After MVP | Real-time pokes, change log compaction, sync status details in the UI. | — |
| 3. Native | Swift client (SQLite) on the same protocol and test vectors (ADR 0001). | — |
| 4. Later | Long-term offline (days), larger workspaces (partial sync per project), maybe real text merging for descriptions. | — |

## Spike: own protocol vs PowerSync

**Purpose:** choose the engine with evidence, not opinion. The model above is fixed; the spike only answers which engine implements it with less risk and effort.

**Timebox:** about **12–16 hours**, realistically two weekends: about 6 hours per engine plus 2–4 hours for shared test cases and comparison. A single weekend is too tight for PowerSync's self-hosted setup (service, replication, JWT). **Hard stop at 16 hours**; whatever is unfinished counts as a result.

**Prerequisites**
- The backend framework and database from ADR 0003, **or** a throwaway Postgres (Docker) with a minimal server. The minimal server should be in the framework ADR 0003 is leaning towards, so the effort numbers mean something.
- Postgres with logical replication enabled (for PowerSync).
- **Not part of the Planning & Design milestone**, which stays code-free. It belongs in a later "Tech stack & foundations" phase (no such milestone exists yet).

**Minimal scenario (same for both)**
- One workspace, one team, two projects: `PUB` (public) and `SEC` (private).
- Three people: an owner, Ana (team member and in `SEC`), Ben (team member, not in `SEC`).
- Issues with title and status. A bare web page that reads from the local store. No design.
- Ana goes offline, changes a status, comes back online; the queued change syncs.
- Ana is removed from `SEC`; her next sync deletes `SEC` from her device.
- An issue moves from `PUB` to `SEC`; it disappears from Ben's device.
- Swift feasibility: own protocol, a tiny Swift command-line client that pulls (about 1 hour). PowerSync, run its Swift SDK against the same setup, or confirm from its docs if time runs out.

**Shared JSON test cases (same files for both)**
1. First sync: Ben gets `PUB`, never `SEC`.
2. Offline status change: queued, then applied once (a duplicate send is ignored).
3. Removed from `SEC`: purged on the next sync, including queued changes for it.
4. Issue moved into `SEC`: gone for Ben; Activity in `PUB` is redacted.
5. Concurrent status changes: the later one wins, both are in Activity.

**Criteria**

| Criterion | How it's measured |
| --- | --- |
| **Gate: no leaks** | All 5 test cases pass. A leak fails the engine outright. |
| Effort | Hours spent, and lines of our own code and config for sync. |
| Where permission rules live | Count of places that define read access (option A: 1; PowerSync: backend + Sync Streams). |
| Hosting needs | Extra services, logical replication, JWT setup, monthly cost on the intended host. |
| Swift feasibility | Did the Swift check work, and how much code would a full client need. |
| Developer experience | Debugging a wrong sync result: how long to find the cause. |
| Failure modes | Service or server down, cursor reset, purge behavior (answers the open question whether PowerSync deletes lost data on its own). |

**Decision rule**
1. If only one engine passes the leak gate, it wins.
2. If both pass, **PowerSync wins only if** it took clearly less effort (roughly a third less of our own code and time), has no hosting blocker, and its read rules can be generated from or checked against the backend's single visibility rule. Otherwise our own protocol wins.
3. **Not done, over the timebox, or inconclusive: our own protocol** (the default).

The result is recorded as a short addendum to this ADR, and the status becomes Accepted.

## Testing

- **Shared test vectors** (JSON): a starting state, a list of mutations from several clients, membership changes, and the expected pull responses and final states. Run against the backend, and later by the TS client and the Swift client. This is the main defense against the Swift client drifting from the TS one.
- **Property-based tests** on the backend: random interleavings of mutations, moves, membership changes and pulls from several users. Invariants:
  - No pulled row is outside the puller's visible projects.
  - After a pull and purge, the local copy equals "server state ∩ visible".
  - Replaying the same push is a no-op (idempotency).
  - Issue numbers are unique per project and never reused.
  - Every change has an Activity entry with its author.
- **Leak tests** for each read path (pull, bootstrap, search, alias, Activity, direct URL): a non-member gets nothing, and a removed member gets a purge on their next pull.
- **Client tests:** queue survives reload (success criterion 9), rebase after pull, rollback on rejection, schema-version reset.
- **Fault injection:** dropped requests, duplicated pushes, out-of-order responses, a closed tab mid-push.

## Consequences

**Good**
- The model (offline scope, conflicts, access loss, IDs, upgrades) is fixed now and doesn't depend on the engine.
- With option A: one place for all access rules, read and write, testable in one query. No extra service, no special Postgres features, cheap hosting.
- The same protocol for web and Swift, proven by shared vectors.
- Works with either backend framework.

**Bad**
- With option A, we own the sync code: change log, rebase, purge, conflicts. More work than a ready engine, mostly in stage 0 and 1. With option B, we run one more service and keep read rules in two places.
- The spike costs 12–16 hours before stage 0.
- No real-time updates in the MVP (30 s polling).
- A full local copy only scales to small and medium workspaces. Partial sync is a later stage.

**Revisit if**
- Option A wins the spike but stage 1 sync takes much longer than planned, or keeps producing bugs: switch the read path to PowerSync (option B). Mutations and backend checks stay.
- Workspaces grow beyond what fits comfortably on a device.
- Live co-editing becomes a goal (CRDT-based editing is a different design).

## Requirements for the backend ADR (0003)

What this ADR needs from the backend, and how each option constrains it:

1. **Transactions** with row locks (per-workspace change counter, per-project issue counter).
2. **Named mutation handlers** with validation and permission checks, idempotent by `(client_id, mutation_id)`.
3. **One visibility query** reused by every read path.
4. **Sync endpoints** (`/sync/pull`, `/sync/push`) in the OpenAPI contract.
5. **Postgres** (or another relational database with transactions). Option A needs nothing special. Options B and C need **logical replication** enabled on the host.
6. **Auth:** option A works with the web's session cookie. Option B needs signed JWTs (JWKS) for its service from day one.

| | NestJS | ASP.NET Core 10 |
| --- | --- | --- |
| Option A | Mutation validators (e.g. zod) can be **shared with the web client**, so optimistic logic and server validation use the same code. | Validators in C#. The web client's optimistic logic stays a simple, separate copy. Shared test vectors keep them aligned. |
| Option B | Any backend. Uploads go to our API. Needs JWT issuance. | Same. |

## What I verified

Checked with web searches on 2026-12-06. Re-check before implementation.

| Claim | Source |
| --- | --- |
| PowerSync Swift SDK is official and stable; macOS 12+, iOS 15+ | [Supported platforms](https://docs.powersync.com/resources/supported-platforms), [Swift SDK docs](https://docs.powersync.com/client-sdks/reference/swift) |
| PowerSync web uses SQLite with IndexedDB or OPFS VFS; OPFS can fail in private browsing | [Supported platforms](https://docs.powersync.com/resources/supported-platforms), [SQLite WASM persistence](https://sqlite.org/wasm/doc/trunk/persistence.md) |
| PowerSync Service repo shows Apache 2.0; the legal page still describes FSL | [powersync-service on GitHub](https://github.com/powersync-ja/powersync-service), [licensing terms](https://powersync.com/legal/licensing-terms). **Conflict, check the LICENSE file before relying on it.** |
| Electric syncs shapes over HTTP; an official Swift client is **not confirmed**, a community one exists | [Electric shapes](https://electric-sql.com/docs/guides/shapes), [ElectricSync (community)](https://github.com/paulharter/ElectricSync) |
| Zero is TypeScript-first; reached 1.0 in 2026 | [Zero docs](https://zero.rocicorp.dev/docs/sync), [InfoQ](https://infoq.com/news/2026/06/zero-version-1) |
| Replicache is in maintenance mode and open source | [replicache.dev](https://replicache.dev/) |
| TanStack DB at 1.0 RC; offline transactions with an outbox and idempotency keys | [Migrate to 1.0 RC](https://tanstack.com/db/latest/docs/guides/migrate-to-1-0-rc), [Offline transactions](https://tanstack.com/db/latest/docs/guides/offline-transactions) |
| **Not verified:** whether PowerSync removes local data of buckets a user loses access to, without extra code | — |

## Owner decisions

Decided on 2026-12-06.

| # | Topic | Decision |
| --- | --- | --- |
| 1 | Sync engine | **Open:** a short spike of both (own protocol vs PowerSync), then choose. Default if not done or inconclusive: own protocol. |
| 2 | Description edit conflicts | Reject the second edit and keep it as the author's draft. |
| 3 | Local data on sign-out | Always deleted. |
| 4 | Freshness of other people's changes | Poll every 30 s while the tab is visible, on focus, and after each send. Real time later as a "pull now" signal. |

## Addendum: spike result (2026-12-07)

**The engine is our own small protocol (option A).** Issue [#31](https://github.com/Hagrid862/Thrustq/issues/31), code and numbers in [`spikes/sync/`](https://github.com/Hagrid862/Thrustq/pull/42).

Both engines passed the leak gate on the same five JSON cases, so rule 2 of the decision rule applies. PowerSync wins only if it meets all three conditions, and it did not:

| Condition | Result |
| --- | --- |
| Clearly less effort, about a third less of our code and time | No. 151 lines of our code and config against 116 for the own protocol. The product client will cost us more than the spike's in-memory one (IndexedDB, persisted queue, retries), so the gap may close, but not clearly in PowerSync's favor. |
| No hosting blocker | No blocker, but one more service, logical replication, a storage database and JWT keys. |
| Read rules generated from or checked against the backend's visibility rule | Not without extra work. Sync Streams needed 10 hand-written queries for what the backend states in one view. |

Learned along the way:

- **PowerSync removes data the user lost access to by itself**, including from its local operation log. This answers the item under "Not verified" above.
- Its Swift SDK synced the same data. A Swift pull for our protocol took 20 lines with no dependency.
- The purge rule must cover **references**, not only rows: a kept Activity entry may name a lost project. The client clears it, and gaining access re-sends such entries.
- The other project of a move is stored apart from the Activity entry, so it can be left out per viewer.
- Pull reads visibility, rows and the new cursor in one repeatable-read transaction.

**Effects on [ADR 0003](0003-backend-and-database.md):** none to change. The web keeps its session cookie, no JWT or JWKS endpoint is needed for sync, and PostgreSQL needs no logical replication.

**Revisit if** stage 1 sync takes much longer than planned or keeps producing bugs, as under [Consequences](#consequences). PowerSync is now a tested fallback.
