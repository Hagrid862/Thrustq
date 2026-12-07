# Sync spike: own protocol or PowerSync

> Issue: [#31](https://github.com/Hagrid862/Thrustq/issues/31). The rules are in [ADR 0002](../../docs/architecture/decisions/0002-offline-and-sync-model.md#spike-own-protocol-vs-powersync), and the result is recorded there.

Throwaway code. Nothing here is meant to be reused as product code, except the five cases and the findings.

**Result: our own protocol.** Both engines passed the leak gate. PowerSync did not need clearly less of our code, adds a service, and defines read access a second time.

## Run it

Needs Docker and Node.js 24 or newer.

```bash
npm ci
npm run up              # Postgres with logical replication, PowerSync 1.29.1
npm run test:own        # five cases, own protocol
npm run test:powersync  # the same five files, PowerSync
node src/bench.ts       # 5,000 issues
node src/serve.ts ben   # leave running; prints a PowerSync token
#   in a second shell:
#   swift swift/own-pull.swift ben
#   PS_TOKEN=... swift run --package-path swift/powersync-pull
npm run down
```

The passwords and the token secret in this folder are made up for the local containers.

## What is where

| Part | Files |
| --- | --- |
| Shared: schema, write path, runner, cases | `db/`, `src/backend.ts`, `src/run.ts`, `cases/` |
| Own protocol: pull, push, client store | `src/own/` |
| PowerSync: service config, Sync Streams, upload connector | `powersync/`, `src/powersync/` |
| Swift checks | `swift/` |

Both engines use the same write path, because PowerSync uploads go to our backend too. The comparison is about the read path and the client.

The server is plain `node:http`, not NestJS. Controllers and decorators would add the same few lines to both.

## Results

Measured on 2026-12-07 on a Mac, with Node clients (no browser).

| Criterion | Own protocol | PowerSync |
| --- | --- | --- |
| Gate: five cases, no leaks | Pass | Pass |
| Our sync code and config, non-comment lines | 116 (pull and push 53, client 63) | 151 (service and Sync Streams 75, client and token 76) |
| Places that define read access | 1 (the `visible_project` view) | 2 (the view for writes, 10 queries in `sync-config.yaml` for reads) |
| Extra services | None | PowerSync service (606 MB image, 124 MiB memory idle), logical replication, a storage database, JWT keys |
| First sync of 5,000 issues | 45 ms | 169 ms |
| 10 changes afterwards | 6 ms | 152 ms |
| Swift check | Worked: 20 lines of Foundation code, no dependency | Worked: SDK 1.17.2, synced the same data. The SDK pulls a 37 MB binary and GRDB. |
| Debugging | A failing case printed the leaked row | A second client in one process hung with no error until each got its own database file name |
| Backend down | The client keeps its queue | Same |
| Sync service down | Not applicable | Uploads still reached the backend (tried). Downloads stop. |
| Access lost | Our client code must purge rows and references | The SDK removed the data by itself, also from its operation log |

The timings include the test harness, which polls the local store. Treat them as "both are fast enough", not as a ranking.

The line counts flatter neither side. The own client here keeps everything in memory. The product version also needs IndexedDB, a persisted queue, retries and a local schema version, which PowerSync has built in. A rough guess is a few hundred more lines for us. A full Swift client on our protocol also needs a local SQLite store and the queue. PowerSync would still need the mapping from its row patches back to our named mutations.

## Findings to carry into the real implementation

1. **Purge references, not only rows.** After losing a project, a kept Activity entry may still name it. The client has to clear that field (`src/own/client.ts`). Case 3 tests it.
2. **Store the other project of a move separately** (`activity_ref`). Each viewer then gets it or not. The own protocol does this with a `case` in the pull query.
3. **Gaining access must re-send entries whose reference becomes visible**, not only the rows of the new project (see the pull query in `src/own/server.ts`).
4. **History follows a moved issue**, except the "moved out" entry, which stays in the project it describes.
5. **Pull in one repeatable-read transaction**, so visibility, rows and the new cursor come from the same moment.
6. **PowerSync's queue holds row patches**, not named mutations. If we ever switch, plan that mapping.

## Not covered

Browser storage (IndexedDB, OPFS), multiple tabs, property-based tests, description conflicts, aliases, search, and a schema change while changes are queued. The 12–16 hour timebox in ADR 0002 was written for a person. An agent did this in one evening, so there is no hours comparison.
