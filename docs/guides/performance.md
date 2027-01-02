# Performance

> Issues: [#139](https://github.com/Hagrid862/Thrustq/issues/139) (umbrella), [#219](https://github.com/Hagrid862/Thrustq/issues/219) (seed), [#220](https://github.com/Hagrid862/Thrustq/issues/220) (measurements), [#221](https://github.com/Hagrid862/Thrustq/issues/221) (bundle budget), [#459](https://github.com/Hagrid862/Thrustq/issues/459) (the screens after the MVP: filters, Inbox, cycles). The criteria are 6 and 7 of the [MVP success criteria](../product/mvp-scope.md#success-criteria):
>
> - **6. Quick create:** from anywhere, `C` → type a title → `Enter` takes under 3 seconds, and the issue appears immediately.
> - **7. Fast:** core actions feel instant (UI updates in under 100 ms, optimistic). Search returns results as you type. Measured with at least 1,000 issues across several projects.

## Measured: success criteria 6 and 7

Measured on 2026-12-13 with [`perf/measure.ts`](../../perf/measure.ts): Chromium 160 driven by Playwright against the **production build** (the `next build` output served as the Docker image serves it, the compiled API, the code of `dev` at commit `d1849cc`) and a database filled by the [seed](setup.md#seed-data): 1,000 issues in 11 projects, 1,226 comments, the owner signed in. All numbers are milliseconds unless a unit says otherwise. `n` is the number of samples, `p50` the median, `p95` the 95th percentile.

**Result: both criteria hold, with a wide margin, on the machine below. No number came near its limit, so nothing had to be fixed for them.** What the numbers do not cover is listed under [What this does not show](#what-this-does-not-show).

| Criterion | Limit | This machine (p95) | CPU 4x slower, 10 Mbit/s (p95) |
| --- | --- | --- | --- |
| 7. A change shows in the row (priority, status) | under 100 ms | 5 ms in the DOM, 14 ms to the next paint | 21 ms in the DOM, 40 ms to the next paint (worst of 24 samples: 73 ms) |
| 7. Search as you type | "results as you type" | 6 ms from key to the last change of the page, 10 ms to the next paint | 12 ms, 21 ms |
| 6. Quick create | under 3 s from `C` to the issue | 900 ms for the whole flow, 700 ms of it typing: the app's part is 17 ms (`C` to the dialog) + 6 ms (`Enter` to the issue in the list header) | 980 ms, the app's part 30 + 11 ms |
| 7. First sync of 1,000 issues | none set | 495 ms from navigation to the first row, the pull itself 151 ms | 1,981 ms, the pull 565 ms |
| 7. List and board scrolling | "feels instant" | no frame over 25 ms in 560 list and 325 board frames (display refresh 8 ms) | project list: 4.6 % of frames over 25 ms, none over 50 ms; team list and board: none over 25 ms |

### How it was measured

One browser, one signed-in owner who sees all 1,000 issues (the largest first sync), the app open on a project of 180 to 240 issues. The clock starts when the page's own `keydown` (or `click`) listener runs and stops at the first change of the DOM that shows the result (`DOM`), or at the first frame painted after it (`next paint`: a `requestAnimationFrame` followed by a message, the usual approximation of "on screen"). The browser's delivery of the key (about 1 ms) and the display's own refresh after the frame are not in the numbers. Every interaction takes the real keyboard path (`J`, `P`, `S`, `C`, `/`, `Enter`), through the real sync engine and local database, with the real server answering in the background.

Two profiles from the same run:

| Profile | What it is | Why |
| --- | --- | --- |
| `desktop` | The machine as it is (Apple M3 Ultra, 28 cores), loopback network | The reference, and the one a run is repeatable on |
| `slow` | Chromium's CPU throttled 4 times, network 10 Mbit/s down, 5 Mbit/s up, 50 ms round trip | A stand-in for a mid-range laptop on a decent connection. It is an emulation: it slows the main thread, not the GPU, memory or storage |

With only 5, 8 or 15 samples, the `p95` column is the largest sample (the 95th percentile of so few is the maximum), so read it as "the worst of n": the safe direction, but not a tail statistic. The 24, 30 and 142 sample rows are real percentiles.

Scrolling is measured in a window with the real GPU, not headless: headless Chromium draws in software and dropped every third frame of a full-width list that the headed one draws without a miss, so headless numbers say more about the renderer than about the app. The frames are those of a `requestAnimationFrame` loop while a wheel is turned in 100 px steps every 16 ms (about 6,000 px a second, a hard flick), and the table says how far the page really moved.

### Optimistic updates

Priority and status of the selected row, changed with `P` or `S`, typing the name, `Enter` (flow F8). 24 samples each. "Row" is the moment the row shows the new value (for a status change: or leaves the window because its group changed).

| What | Profile | n | p50 | p95 | max |
| --- | --- | --- | --- | --- | --- |
| Priority, `Enter` to the row | desktop | 24 | 4 | 5 | 5 |
| Priority, `Enter` to the next paint | desktop | 24 | 12 | 14 | 14 |
| Status, `Enter` to the row | desktop | 24 | 3 | 4 | 4 |
| Status, `Enter` to the next paint | desktop | 24 | 10 | 14 | 22 |
| Open a picker (`P`, `S`) to the next paint | desktop | 48 | 12 | 14 | 22 |
| Priority, `Enter` to the row | slow | 24 | 14 | 21 | 23 |
| Priority, `Enter` to the next paint | slow | 24 | 28 | 38 | 39 |
| Status, `Enter` to the row | slow | 24 | 14 | 18 | 19 |
| Status, `Enter` to the next paint | slow | 24 | 26 | 40 | 73 |
| Open a picker to the next paint | slow | 48 | 31 | 38 | 65 |

The change is applied to the local copy first and the server is told afterwards, so the time does not depend on the network: the `slow` network adds nothing here, only the slower CPU does.

### Bulk edit

Bulk edit ([#453](https://github.com/Hagrid862/Thrustq/issues/453), P16): 50 issues are marked with `Shift+J` and changed in one step each, with the keys of one issue: `S`, a few letters, `Enter` (status); `A` (assignee); `L` (a label). Measured on 2026-12-16 with [`perf/bulk-measure.ts`](../../perf/bulk-measure.ts) (the stack of `measure.ts`, run the same way): Chromium driven by Playwright against the **production build** and the seed above (1,000 issues in 11 projects, the owner signed in), the app open on the project list of the biggest project (200 issues, 40 rows in the DOM), 50 issues marked. The clock starts at the `keydown` of the `Enter` that picks and stops at the first change of the DOM in which **every drawn marked row** shows the new value (`DOM`), or at the first frame painted after it (`next paint`), as in the table above. Each step alternates its value (In Progress, In Review; Ben, Ada; the label on, off), so every sample changes all 50 issues. 8 samples each. `slow` is the CPU 4 times slower of the other table, without its network profile.

| What | Profile | n | DOM p50 | DOM max | Next paint p50 | Next paint max |
| --- | --- | --- | --- | --- | --- | --- |
| Status of 50 issues | desktop | 8 | 13 | 14 | 17 | 26 |
| Assignee of 50 issues | desktop | 8 | 8 | 9 | 9 | 11 |
| Labels of 50 issues | desktop | 8 | 6 | 7 | 10 | 22 |
| Status of 50 issues | slow | 8 | 44 | 52 | 53 | 62 |
| Assignee of 50 issues | slow | 8 | 37 | 40 | 43 | 52 |
| Labels of 50 issues | slow | 8 | 27 | 31 | 45 | 52 |

**Within the budget of criterion 7 (under 100 ms): the worst sample is 26 ms on this machine and 62 ms with the CPU 4 times slower.** Like one issue, the change is applied to the local copy first, so the network adds nothing. What keeps it that cheap is [`SyncEngine.mutateMany`](../../apps/web/lib/sync/engine.ts): the 50 optimistic changes reach the store in one batch (one re-render of the list, not 50) and the queue in one transaction. The push is also one request: the script counted every push request of the run, 24 of them for 24 steps, each with exactly 50 mutations (a request holds at most 100, `SYNC_LIMITS.mutationsPerPush`: more go out as several requests of the same push). The server takes about 0.4 s to answer 50 mutations of one project on this machine (p50 437 ms, longest 565 ms; 429 and 590 ms with the slow CPU), which the person doesn't wait for. In jsdom, `components/bulk-budget.test.tsx` runs the same three steps through the real list and engine with 1,000 issues and holds what doesn't depend on the machine (one update of the store and one push of 50 mutations per step, a small window of rows in the DOM); it prints about 15 to 50 ms for `Enter` to the rows and the queue, which is not the number to quote.

**A label on thousands of issues** ([#606](https://github.com/Hagrid862/Thrustq/issues/606)). The store replays one mutation per issue, and each label mutation read every `issue_label` row of the copy and of the changes before it, so the time grew with the square of the selection. `SyncView.issueLabels` now answers from an index by issue, built once per replay. Measured on 2026-12-22 in Node with the test runner (not a browser), on a machine with other work (load average about 15 on 28 cores), 5,000 of 50,000 issues selected; `Enter` is the real project list, picker and engine in jsdom, the other rows call the engine alone:

| What blocks the tab | Before | After |
| --- | --- | --- |
| Add the label: `Enter` in the picker | 13.3 s | 0.30 s |
| Remove it: `Enter` in the picker | 15.3 s | 0.28 s |
| `mutateMany`, add / remove | 12.8 / 14.7 s | 0.09 / 0.06 s |
| Replaying the queue after a pull, 5,000 / 10,000 queued | 12.8 / 28.6 s | 0.02 / 0.03 s |

`lib/store/view-budget.test.ts` holds that the time grows with the number of issues and no faster (16 times the issues: about 20 times the time, 250 before).

### Quick create (criterion 6)

`C` from the project list, a 27-character title typed at 25 ms a key (0.7 s of typing, a brisk typist), `Enter`. Half of the 30 samples time the issue appearing in the project header's counter ("57/181"): the issue is in the local copy and the list. The other half time the toast "APP-201 created", which carries the number the server gave the issue and so waits for its answer.

| What | Profile | n | p50 | p95 | max |
| --- | --- | --- | --- | --- | --- |
| `C` to the open dialog, next paint | desktop | 30 | 13 | 17 | 42 |
| `Enter` to the issue in the header counter, DOM | desktop | 15 | 2 | 6 | 6 |
| `Enter` to the next paint | desktop | 15 | 6 | 21 | 21 |
| `Enter` to the toast with the server number | desktop | 15 | 80 | 342 | 342 |
| Whole flow, from before `C` to the issue shown, typing included | desktop | 15 | 847 | 900 | 900 |
| `C` to the open dialog, next paint | slow | 30 | 22 | 30 | 80 |
| `Enter` to the issue in the header counter, DOM | slow | 15 | 6 | 11 | 11 |
| `Enter` to the next paint | slow | 15 | 16 | 27 | 27 |
| `Enter` to the toast with the server number | slow | 15 | 146 | 258 | 258 |
| Whole flow, typing included | slow | 15 | 927 | 980 | 980 |

The limit of 3 seconds is for a person, so typing is in it: the app's part is about 0.1 s at worst (the issue shows in the list within 6 to 11 ms; the confirmation toast needs the server's answer, 0.08 s on loopback and 0.15 s with 50 ms of round trip), and the rest is typing. So the criterion holds for any title that takes under about 2.8 s to type: at 100 ms a key (about 120 words a minute) that is 28 characters, at 150 ms a key 18. Typing time is the person's, not the app's.

### Search as you type

`/`, then six queries typed one key at a time with 90 ms between keys (`keyboard shortcuts`, `filter panel`, `sync indicator`, `APP-1`, `the board fails`, `migrate`), twice: 142 keystrokes over all 1,000 issues. The search runs in the local copy and scans every issue on each key (titles, IDs, old IDs, descriptions and comments, [`lib/issue/search.ts`](../../apps/web/lib/issue/search.ts)) and shows at most 20 results. The time runs from the key to the last change of the results list (the page quiet for 80 ms afterwards), so it also counts a render that happens in a later task than the input; a key that leaves the same results changes nothing but the box and counts as its input update. Every query ended with results.

| What | Profile | n | p50 | p95 | max |
| --- | --- | --- | --- | --- | --- |
| `/` to the open search, next paint | desktop | 12 | 15 | 39 | 39 |
| Keystroke to the last change, DOM | desktop | 142 | 5 | 6 | 10 |
| Keystroke to the next paint | desktop | 142 | 7 | 10 | 12 |
| `/` to the open search, next paint | slow | 12 | 15 | 59 | 59 |
| Keystroke to the last change, DOM | slow | 142 | 9 | 12 | 20 |
| Keystroke to the next paint | slow | 142 | 14 | 21 | 32 |

### First sync

A fresh browser profile (nothing on the device), the owner opens a project: the page loads, the engine pulls everything the person may see (1,000 issues, 1,226 comments, aliases, Activity, labels), writes it to IndexedDB and fills the store, and the first rows appear. 8 samples. "Warm" is a reload of the same page with the local copy filled.

| What | Profile | n | p50 | p95 | max |
| --- | --- | --- | --- | --- | --- |
| Navigation to the first issue row | desktop | 8 | 452 | 495 | 495 |
| Of it, the pull request (start to last byte) | desktop | 8 | 114 | 151 | 151 |
| Reload with the local copy: to the first row | desktop | 8 | 256 | 271 | 271 |
| Navigation to the first issue row | slow | 8 | 1,931 | 1,981 | 1,981 |
| Of it, the pull request | slow | 8 | 549 | 565 | 565 |
| Reload with the local copy: to the first row | slow | 8 | 719 | 747 | 747 |

The answer is about 8,287 rows, 3.13 MB of JSON and 572 kB on the wire (gzip). On the server the same pull is held to a budget by `apps/api/src/sync/pull-budget.spec.ts` (5,000 issues: under 1 s, 8 MB, 27 statements, see [below](#the-pulls-statements); [decision 31](../architecture/sync-protocol.md)). The first sync is one answer without paging, so its size grows with the workspace: 5,000 issues are about 6.9 MB of JSON (that spec's figure). It is sent while it is read ([a large first sync](#a-large-first-sync)).

A push has a budget of its own: [Push budget](#push-budget).

### Moving around

With the local copy filled, a click or key to the new rows on screen. 8 samples each. These are not criteria, but they are what "instant" feels like day to day.

| What | Profile | p50 | p95 |
| --- | --- | --- | --- |
| Another project from the sidebar, next paint | desktop | 42 | 66 |
| The team list (all of a team's projects), next paint | desktop | 40 | 47 |
| Open an issue (`Enter` on a row), next paint | desktop | 27 | 49 |
| Another project from the sidebar, next paint | slow | 175 | 207 |
| The team list, next paint | slow | 169 | 265 |
| Open an issue, next paint | slow | 128 | 281 |

### Scrolling

The Web app project (180 to 240 issues) and the Web team list (about 410 issues in four projects) as lists, and the Web app board (the Backlog column, the tallest, has 60 to 80 cards). Both views are virtualized, so only a window is in the DOM (about 30 rows, 50 to 60 cards). Five runs of a flick down and up each. "Scrolled" is how far the page really moved in one flick: the project list is shorter than a flick, so it stops at its end.

| What | Profile | frames | frame p50 | frame p95 | worst | over 25 ms | over 50 ms | long tasks | scrolled (px) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Project list | desktop | 280 | 7.0 | 14.2 | 16 | 0 | 0 | 0 | 4,050 of 6,000 (the end) |
| Team list | desktop | 280 | 7.2 | 14.3 | 15 | 0 | 0 | 0 | 6,000 of 6,000 |
| Board column, vertical | desktop | 185 | 6.9 | 8.0 | 9 | 0 | 0 | 0 | 4,000 of 4,000 |
| Board, horizontal | desktop | 140 | 6.9 | 8.4 | 14 | 0 | 0 | 0 | 638 (the end of the board) |
| Project list | slow | 280 | 13.9 | 21.5 | 36 | 13 (4.6 %) | 0 | 0 | 4,410 of 6,000 (the end) |
| Team list | slow | 280 | 13.8 | 21.7 | 22 | 0 | 0 | 0 | 6,000 of 6,000 |
| Board column, vertical | slow | 185 | 12.9 | 19.5 | 22 | 0 | 0 | 0 | 4,000 of 4,000 |
| Board, horizontal | slow | 140 | 6.8 | 8.5 | 15 | 0 | 0 | 0 | 638 |

The display refreshes at 120 Hz, so a frame is about 8 ms when nothing is late; on a 60 Hz display the same page sits at 16.7 ms. A frame over 25 ms here is three missed refreshes. At 4 times slower CPU the project list dropped 4.6 % of its frames (one in twenty) over 25 ms in this run, and 6 to 14 % in earlier runs of the same script; no frame took 50 ms and no long task (50 ms or more of the main thread) happened while scrolling. That is the one place the throttled profile shows a limit, and it is a scroll that is smooth but not perfect, not a stall: recorded here, not fixed.

### What changed between two runs

The same script ran on `dev` before and after #222 (security headers and the nonce CSP, which made every page rendered on demand). Nothing in the criteria moved, but loading did:

| What | Before #222 (p50) | After (p50) |
| --- | --- | --- |
| Cold: navigation to the first row, this machine | 420 ms | 452 ms |
| Cold, slow profile | 1,857 ms | 1,931 ms |
| Warm reload, this machine | 213 ms | 256 ms |
| Warm reload, slow profile | 534 ms | 719 ms |

A warm reload is about 40 ms slower on this machine and 185 ms on the slow profile, and a cold load 30 to 75 ms: the HTML of a page is now built per request instead of served as a static shell (I did not check that this is the whole cause). It is within what the criteria allow and is not a defect; it is here so that the next change to loading can be compared with it.

### What this does not show

- **One machine.** An Apple M3 Ultra is far faster than most people's laptops, and the `slow` profile only emulates a slower main thread. A real mid-range laptop, an older phone, Safari and Firefox were not measured. Phone web (#206, #207) was not measured at all.
- **Loopback.** The API, the database and the browser share one machine. A deployed app adds the network (the `slow` profile adds 50 ms of round trip and 10 Mbit/s to the first sync and the confirmation toast, nothing else waits for the network), and a database in another datacenter makes the pull slower. Measure again after the first deploy (#141).
- **One workspace shape.** 1,000 issues in 11 projects, the owner seeing all of them. A person who sees a part pulls less. The largest single list is the team list of about 410 issues; nothing in the app shows all 1,000 in one list (My issues shows the person's own). Search is the one thing that works across all of them, and is measured so.
- **Warm, signed in, on a project page.** Quick create is measured from the project list. From My issues, the board or an issue page it is the same dialog, but those starts were not timed.
- **The numbers are from this script, not from the end-to-end suite.** `perf/measure.ts` was written for this issue. The Playwright suite in `apps/e2e` ([#213](https://github.com/Hagrid862/Thrustq/issues/213), #137) times nothing; a timing check added there should reuse `timeKey` from this script.
- **Clocks.** The clock stops at the frame painted, not at the photons, and a key reaches the page about 1 ms after the browser got it.

### Measure again

The script needs a running stack on the production build and a seeded database; both profiles take about 10 minutes. From the repository root:

```bash
# 1. A local PostgreSQL, migrated, and seeded (see "Seed data" in setup.md).
docker run -d --name thrustq-perf-pg -e POSTGRES_USER=thrustq -e POSTGRES_PASSWORD=thrustq -e POSTGRES_DB=thrustq -p 127.0.0.1:55300:5432 postgres:18-alpine
export DATABASE_URL=postgres://thrustq:thrustq@127.0.0.1:55300/thrustq
pnpm install && pnpm prepare:shared
pnpm --filter @thrustq/api migrate

# 2. The production builds. The web build bakes in where /api goes (API_URL).
API_URL=http://127.0.0.1:3318 pnpm build
node apps/api/dist/seed/main.js --reset

# 3. The API (development mode only to allow the local mail transport) and the web app as the Docker image runs it.
#    PUBLIC_APP_URL must equal the origin the browser opens.
NODE_ENV=development PORT=3318 PUBLIC_APP_URL=http://localhost:3319 node apps/api/dist/main.js &
cp -R apps/web/.next/static apps/web/.next/standalone/apps/web/.next/static
(cd apps/web/.next/standalone && PORT=3319 HOSTNAME=127.0.0.1 node apps/web/server.js) &

# 4. The measurements. Their own dependencies (playwright-core, pg), outside the pnpm workspace.
cd perf
pnpm install --ignore-workspace
npx playwright-core install chromium   # once per machine; a browser installed for `apps/e2e` is reused only if it is the same revision
APP_URL=http://localhost:3319 OUT=/tmp/perf.md node measure.ts
```

Options (environment variables): `PROFILES=desktop` or `slow`; `ONLY=optimistic,search` runs some scenarios (`first-sync`, `optimistic`, `quick-create`, `search`, `navigation`, `list-scroll`, `board-scroll`, and for the [screens after the MVP](#the-screens-after-the-mvp) `filter`, `inbox`, `cycle-relations`); `RUNS=0.5` or `2` scales the number of samples; `SCROLL_HEADLESS=1` scrolls without opening a window; `OUT` writes the Markdown and a `.json` next to it. The script signs in by writing a session row for `ada@seed.example.test` into the database (`DATABASE_URL`), so it needs no email: **point it only at a local database.** Every run changes the data (quick create adds issues, the optimistic samples change statuses): run `node apps/api/dist/seed/main.js --reset` again before a run you want to compare. `pnpm typecheck` in `perf/` checks the script.

## Push budget

[#487](https://github.com/Hagrid862/Thrustq/issues/487). `apps/api/src/sync/push-budget.spec.ts` holds the server's time and statements for one push of **one mutation**, and runs with the other API tests (`pnpm test`). In CI it runs by itself, in the `check` job.

| Mutation | p50 | p95 | Statements |
| --- | --- | --- | --- |
| `issue.set_status` | 35 ms | 50 ms | 29 |
| `comment.create` | 30 ms | 50 ms | 31 |
| `issue.create` | 30 ms | 50 ms | 43 |

The times are for the reference machine below; a slower machine gets them stretched, at most 3 times. So a push over 90 ms at p50 (105 ms for `issue.set_status`) or 150 ms at p95 fails on every machine. A push may send no more statements than the table says, whatever the machine.

**How it is measured.** The test writes the [seed](setup.md#seed-data) (1,000 issues in 11 projects) into its own database and pushes as the owner to `POST /api/sync/push`, in process (supertest, not the production build), each sample on another issue that somebody else created, so there is somebody to tell: a status change and a comment notify them, and `issue.create` assigns its new issue to them (assignment marker and notification). The time is the whole request: HTTP, validation, permissions, the handler, notifications, the change log and the commit. After 5 warm-up pushes, each kind gets 5 rounds, 2 s apart: 20 baselines, then 20 pushes. A round's p50 is its 10th time and its p95 its 19th (nearest rank), and the **fastest round** is compared with the budget. The pauses are so that one stall of the machine or the database doesn't cover every round ([#638](https://github.com/Hagrid862/Thrustq/issues/638)). The database is vacuumed, analyzed and checkpointed after the seed, so that this work doesn't run during a measurement.

**The baseline.** A limit in ms alone fails on a slow or busy runner (see [#383](https://github.com/Hagrid862/Thrustq/pull/383), the same problem in the web app's `filters-budget`). The baseline is a transaction of 26 indexed reads and one insert, sent to the same database with no code of the app in it. The budget is multiplied by `min(3, max(1, fastest baseline p50 / 4 ms, CPU calibration))` for p50 and the same with `p95 / 6 ms` for p95 (the calibration is the one of `pull-budget.spec.ts`, `apps/api/src/test/budget.ts`). Code that got slower should slow neither. The limit of 3 keeps a slow moment of the baseline from hiding any delay at all; a runner more than 3 times slower than the reference machine would fail the test without a change in the code. The baselines run in a block of their own: alternated with the pushes, the garbage of a push that allocates a lot was collected during the baseline and stretched that push's own budget.

**Measured** on 2026-12-22 on the machine of the `desktop` profile (Apple M3 Ultra, PostgreSQL 18 in Docker), **which was busy with other work the whole time** (load average 10 to 16 on 28 cores), so read the numbers as an upper estimate for this machine. 20 runs of the test, all passed; per run the fastest round, then the median and the slowest of the 20 runs:

| Mutation | p50, median (slowest) | p95, median (slowest) |
| --- | --- | --- |
| `issue.set_status` | 10.9 ms (13.3) | 12.4 ms (14.9) |
| `comment.create` | 11.2 ms (13.8) | 12.4 ms (15.4) |
| `issue.create` | 14.7 ms (16.8) | 16.1 ms (18.9) |

The baseline was about 5.5 ms p50 (5.0 to 7.6) and 6.4 ms p95 (5.7 to 8.9). The budgets are two to four times these medians: the test is there to catch a push that got several times slower, not a drift of a few milliseconds. New round trips (a query per person or per row, where the sample has them) are caught by the statement limits, which the times would not catch. **It does not catch a missing index**: with 1,000 issues a sequential scan costs too little to reach a budget (tried in the review of [#562](https://github.com/Hagrid862/Thrustq/pull/562)).

**On CI** (GitHub's `ubuntu-latest`, [#562](https://github.com/Hagrid862/Thrustq/pull/562), same day), 20 runs of the spec on its own, the last 10 with every core kept busy, and one run inside the whole `pnpm test`. All passed. "Held" is the time divided by the factor, which is what meets the budget:

| Runner | p50 measured | p50 held | p95 measured | p95 held |
| --- | --- | --- | --- | --- |
| Spec on its own (runs 1 to 10) | 11 to 15 ms | 7 to 10 ms | 12 to 17 ms | 10 to 14 ms |
| Every core busy (runs 11 to 20) | 16 to 24 ms | 5 to 12 ms | 20 to 34 ms | 6 to 18 ms |
| Inside `pnpm test`, beside the other test files | 29 to 32 ms | 10 to 11 ms | 38 to 47 ms | 13 to 14 ms |

The last row is why the baseline is there: measured, `comment.create` was over its 30 ms inside the full test run.

**Slow machine and regression, tried by hand on the development machine, not on CI.** The test passed with the database limited to half a CPU (`docker run --cpus=0.5`) and also with the test process on macOS's background priority (`taskpolicy -b`). About 50 ms of CPU work added to every mutation failed the test in each of the three conditions (as is, half a CPU, background priority), but **not every kind each time**: with the machine busy and the factor between 2 and 3, `issue.create` passed as is, and `issue.set_status` and `comment.create` passed with half a CPU. A delay of that size is caught for sure only while the factor stays low.

**When it fails.** The log line `[push budget]` has the measured time, the baseline and the factor of each kind. More statements: see what the change added and raise the number in `BUDGETS` and in the table if the round trips are worth it. Too slow: profile the handler; a budget is raised only with the new measurement here and the reason in the pull request. `notify.spec.ts` holds what notifications add (one statement to a mutation that tells nobody, five to one that tells someone, however many people).

Not covered: a push of many mutations (bulk edit sends up to 100, [above](#bulk-edit)), other mutation kinds, concurrent pushes to one workspace, and the network.

## The screens after the MVP

The post-MVP work added three things that a person uses all day and that grow with the data: the **filters** ([#422](https://github.com/Hagrid862/Thrustq/issues/422), [#433](https://github.com/Hagrid862/Thrustq/issues/433): any or all, "is not", and the cycle, due date, created, updated and creator fields), the **Inbox** ([#436](https://github.com/Hagrid862/Thrustq/issues/436)) and the **cycle pages** with **relations** ([#427](https://github.com/Hagrid862/Thrustq/issues/427), [#429](https://github.com/Hagrid862/Thrustq/issues/429)). [#459](https://github.com/Hagrid862/Thrustq/issues/459) measures them the way the criteria above were measured, records what it found, and sets budgets from it.

### The seed

The seed of 1,000 issues ([Seed data](setup.md#seed-data)) has them now: **36 cycles** (12 for each of the three teams, 4 weeks each; the issues are in the cycle that holds their creation date, 85 % of them), **80 relations** (`blocks`, `related`, `duplicate_of`, each between two issues of one project), and **600 notifications** (500 for the owner, whom the measurements sign in as, 138 of them unread, and 100 for Ben). The rows are made after the issues from a random source of their own, so the 1,000 issues and their comments are exactly the ones measured above. Every team has cycles **turned off**, as a team that used them and stopped (decision P3 keeps its cycles readable): the hourly cycle job does not roll such a team over, so the seed needs no clock and a run does not change the data. The price: "Current cycle" is not in the sidebar, and the measurement opens a cycle from the Cycles page by its address.

### Measured

2026-12-16, with [`perf/measure.ts`](../../perf/measure.ts) (`ONLY=first-sync,filter,inbox,cycle-relations`), on the machine and the production build described [above](#measured-success-criteria-6-and-7), the code of `dev` at commit `73eb1a3` plus this change, the seed of the paragraph before. All numbers are milliseconds. **DOM** is the click or key to the first change of the page that shows the result, **paint** the first frame after it (the same clocks as above); `p50` is the median and `p95` the 95th percentile. With 5 to 24 samples the `p95` is at or near the largest sample, not a tail statistic (see [How it was measured](#how-it-was-measured)).

| What | n | desktop DOM p95 | desktop paint p50 / p95 | slow DOM p95 | slow paint p50 / p95 | Budget (p95 paint), desktop / slow |
| --- | --- | --- | --- | --- | --- | --- |
| Filter: a status or priority value, click to the new list (team list of Web, 413 issues) | 12 | 46 | 34 / 50 | 188 | 92 / 205 | 75 / 310 |
| Filter: "Match any" and "Match all" over two or three conditions | 18 | 32 | 36 / 37 | 92 | 92 / 119 | 60 / 180 |
| Filter: a cycle, "Overdue", "Last 30 days" (the fields of #433) | 18 | 31 | 33 / 34 | 85 | 58 / 94 | 55 / 145 |
| Filter: "Clear filters" | 12 | 32 | 34 / 35 | 91 | 94 / 112 | 55 / 170 |
| Inbox: open from the sidebar to the first row (500 notifications, 32 rows in the DOM) | 8 | 31 | 33 / 56 | 199 | 118 / 241 | 85 / 365 |
| Inbox: `U` on the selected row to the count in the sidebar | 24 | 2 | 3 / 3 | 11 | 15 / 21 | 30 / 35 |
| Inbox: "Mark all as read" to the count gone from the sidebar | 5 | 4 | 40 / 40 | 24 | 65 / 77 | 60 / 120 |
| Cycle: from the Cycles list to the rows of a cycle (up to 21 issues in the window) | 8 | 48 | 33 / 77 | 341 | 182 / 410 | 120 / 615 |
| Relations: an issue opened from a relation link | 8 | 30 | 31 / 32 | 143 | 139 / 149 | 50 / 225 |

Scrolling the Inbox, a flick of about 6,000 px down and up (500 rows, a window of about 30 in the DOM), in a window with the real GPU:

| Profile | frames | frame p50 | frame p95 | worst | over 25 ms | over 50 ms | long tasks | scrolled (px) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| desktop | 280 | 7.3 | 14.7 | 29 | 1 (0.4 %) | 0 | 0 | 6,000 of 6,000 |
| slow | 280 | 13.7 | 20.2 | 22 | 0 | 0 | 0 | 6,000 of 6,000 |

How each was measured: the filters on the team list of Web, the largest list (413 issues in four projects), by clicking in the panel, from an empty filter; ten clicks a pass, six passes, 60 clicks, **every one of them changed the list**: a status, a priority, "Match any", "Match all", "Clear filters", then a cycle, "Overdue", "Match any", "Last 30 days", "Clear filters". The clock stops at the first change of the rows in the window or of a group header's count ("Todo 80 issues"). The Inbox is the owner's own: opened from the sidebar of a project page with the local copy filled; `U` toggled 24 times (so the state ends as it began); "Mark all as read" on a new device each time, with the marks put back in the database before it; the marks of the owner were restored after the run (362 read, 138 unread, as seeded). A cycle is opened from the Cycles page of the Web team (its 12 cycles are all past, see [the seed](#the-seed)) and the relation row is measured by clicking the first link of the Relations region of an issue that blocks another (8 samples, issues of the Web team).

What the numbers say:

- **Nothing on the desktop profile comes near 100 ms.** The slowest p95 to paint is the cycle page at 77 ms; the filters are 34 to 50 ms, because a click re-selects over the 413 issues and draws the window of rows again. They are slower than a change to one row (14 ms at p95 to paint, [above](#optimistic-updates)) because the whole list is selected and drawn again; how that grows with the data is held by the [unit-level checks](#checked-in-ci) below.
- **On the 4 times slower profile most of them pass 100 ms at p95**: the filter by status or priority (p50 92, p95 205 ms), any or all (119), "Clear filters" (112), opening the Inbox (241), a cycle (410) and a relation link (149). Only the p50 of the filter rows stays under 100 ms (58 to 94). Criterion 7's limit is for a change a person makes to an issue (the rows [above](#optimistic-updates), 21 ms at p95 on this profile), and these are a whole list or a whole page drawn again, so nothing was fixed here; the numbers are recorded so that a change to them is seen. It is an open point of the pull request that added this section.
- **Marking is instant**: `U` changes the count in 2 to 11 ms of DOM; "Mark all as read" in 4 (desktop) to 24 ms (slow) of DOM, and 40 to 77 ms to paint, because 138 rows change.
- **The Inbox scrolls as the lists do**: the desktop flick had one frame over 25 ms in 280, none over 50 ms, no long task.

**First sync grew with the seed.** The owner's pull is 9,122 rows (8,287 before), 3,448 kB of JSON (3.13 MB before) and 644 kB on the wire (572 kB). Cold, desktop: p50 492 ms, p95 525 ms from navigation to the first row (452 and 495 before), the pull itself 130 / 144 (114 / 151), a reload with the local copy 272 / 279 (256 / 271). Slow: 2,090 / 2,191 (1,931 / 1,981), pull 592 / 610 (549 / 565), reload 821 / 894 (719 / 747). The earlier numbers are from 2026-12-13 and `d1849cc`, so the difference is the 835 new rows **and** every change to `dev` since, not the seed alone; a run with the old seed on the new code was not made. The first sync still has no budget of its own ([First sync](#first-sync)).

**Repeatable.** A second run on the desktop profile the same day gave p95 to paint of 52, 44, 37 and 39 ms for the four filter rows, 60 ms for opening the Inbox, 17 ms for `U` (one slow frame among 24; the first run had 3), 48 ms for "Mark all as read", 80 ms for a cycle and 32 ms for a relation: within 3 to 14 ms of the first, except `U`.

### Budgets

The budget of a number in the table is its p95 to the next paint **times 1.5, rounded up to 5 ms, and never under 30 ms**, per profile. A limit this loose is meant to catch a jump, an accidental render of the whole list or a loop that grows with the data, and not a drift of a few milliseconds; the margin is larger than the bundle budget's 10 % because a timing moves from run to run (the table above and the second run) where a file size does not. The budgets are in `perf/measure.ts` (`BUDGETS`): the script prints a table at the end of each profile (the p95, the limit, `ok` or **over**) and **exits with 1 when a limit is passed**. The Inbox's scrolling has one: no frame over 50 ms and no long task, as measured. They apply to the seed above, the machine above and the production build; a run on another machine says so before it says "over".

**This is not in CI.** The script needs a running stack, a seeded database and a window with a GPU for the scrolling, and takes minutes; its times depend on the machine, and a wall-clock limit on a shared runner fails one run in two (the reason `filters-budget.test.tsx` compares with a baseline). To change a budget, run the script, put the new p95 in the table, say why in the pull request, and change `BUDGETS` and this table together.

### Checked in CI

What CI can check without a browser, because it does not depend on the machine, is how the work **grows**: the same selector over 250 and over 8,000 rows, the fastest of several runs each, alternated; the limit is halfway between linear and quadratic growth on a log scale (180 times for 32 times the data, linear is about 32 to 40).

| Test | What | Measured growth for 32 times the rows |
| --- | --- | --- |
| `apps/web/components/filters-budget.test.tsx` (since [#198](https://github.com/Hagrid862/Thrustq/issues/198), the conditions of #433 added in [#433](https://github.com/Hagrid862/Thrustq/issues/433)) | `selectIssueGroups` with filters, the list's re-render, the filters panel | linear; the limit is `MAX_SELECTOR_GROWTH` |
| `apps/web/lib/store/inbox-budget.test.ts` ([#459](https://github.com/Hagrid862/Thrustq/issues/459)) | `selectInboxIds` and `selectUnreadInboxCount` over 250 and 8,000 notifications | 32 to 33 times (three runs): linear. 8,000 notifications take about 3 ms for both selectors |

### What this does not show

- The same limits as [above](#what-this-does-not-show): one machine, loopback, one workspace shape, warm and signed in.
- **The cycles are all past** and the team has cycles off. The job that rolls issues over, the running cycle's progress as the day changes and the sidebar's "Current cycle" are not in the numbers.
- **Relations** are measured on the click of a link to an issue that has them, not on a list: the "blocked" mark on the rows was not measured on its own, and the seed has only 80 relations on 1,000 issues, so few rows in a window have one.
- **Notifications that arrive** while the Inbox is open, the email digest and the webhooks were not measured; what the notifications cost a push is in [Push budget](#push-budget).
- **Shared views, webhooks and bulk edit** ([#444](https://github.com/Hagrid862/Thrustq/issues/444), [#446](https://github.com/Hagrid862/Thrustq/issues/446), [#453](https://github.com/Hagrid862/Thrustq/issues/453)) were not in `dev` when this was measured.

## Warm start and search at 50,000 issues

[#610](https://github.com/Hagrid862/Thrustq/issues/610). The seed with `--issues 50000` (65,000 comments, 200,000 Activity entries), the owner signed in, the production build in headless Chromium on an Apple M3 Ultra that other work kept loaded (load average 20 to 45), so read the figures as approximate. Before and after alternated. The script was a temporary one and is not in the repository.

| | Before | After |
| --- | --- | --- |
| Warm start of a project, navigation to the first row (15 runs): p50 / worst | 2.87 / 3.25 s | 0.94 / 1.04 s |
| Warm start of My issues (5 runs): p50 / worst | 2.78 / 2.99 s | 0.92 / 1.03 s |
| Longest task during a warm start | 0.8 to 1.1 s | under 60 ms |
| Search as you type, key to next paint (424 keys): p50 / p95 | 136 to 146 / 166 to 175 ms | 51 to 58 / 70 to 80 ms |

A warm start is a new browser process with the local copy already in IndexedDB. About 0.4 s of it passes before the database can be read at all: the browser opens its storage.

- **The copy is read in two steps** (`apps/web/lib/store/load.ts`), inside one read transaction and in slices of 10,000 rows. The screen is drawn when what lists and boards read is in. Comments, Activity and old issue IDs, most of the rows, are in about 2 s after navigation; until then the issue page says that Activity is loading, and an open search runs again when they arrive. Editing starts once the whole copy is read and the person is confirmed.
- **A search reads the comments once**, grouped by issue (`apps/web/lib/issue/search.ts`), and again only after a comment changes.
- **The first key after a load is slower**, about 130 ms before and after: it folds the titles, and the next longer words fold the texts.

## The pull's statements

`pull-budget.spec.ts` holds a pull to **29 statements**, whatever the size of the workspace: the transaction, the checks, one read for each synced entity outside the user scope and **one read for the whole user scope** (#484). A snapshot (a first sync, or a bootstrap) reads the nine entities that grow with the workspace through a cursor (#617): a declare and one fetch per 2,000 rows each instead of the one read, and one statement to plan the cursors, 46 for the spec’s 5,000 issues.

**When the budget still has to change.**

| A new synced entity of | Budget |
| --- | --- |
| the user scope (`assignment_marker`, `notification`, `issue_subscription`, `notification_preference`, `group_collapse`, `favorite`) | unchanged: registering it in `syncScopeOf` puts it into the shared read |
| any other scope (workspace, team, project, shared) | one more statement in the first sync |

The others keep one read each on purpose. Their tables are the large ones (issues, aliases, comments, Activity), and the shared read sends every row as JSON built by the database (`to_jsonb`), which was not measured at that size. An incremental pull reads only the entities that changed: two statements (rows and scopes) for each, and two for all of the user scope together. `pull-user-scope.spec.ts` holds both user-scope counts and compares the rows with a column-by-column read.

**Re-measured on 2026-12-22** (server only, in process against the test database, on the machine of the `desktop` profile; the browser numbers above were not re-measured):

| First sync, 5,000 issues | Statements | Time, fastest run |
| --- | --- | --- |
| 16,020 rows, 6.99 MB, before | 29 | 148 and 171 ms |
| the same, after | 25 | 130, 142 and 147 ms |
| with 5,000 notifications, subscriptions and markers more (31,020 rows, 12.0 MB), before | 29 | 206 and 211 ms |
| the same, after | 25 | 199 ms |

10 changes afterwards take 10 statements and 13 to 18 ms, before and after. The row with the extra user-scope rows came from a temporary copy of the spec that is not in the repository.

**The first request of an API instance costs one statement more:** `RateLimiter` deletes the rows of ended windows then, and once an hour. It was the reason for the budget test failing now and then with one statement over, when the first run happened to be the fastest one; the test now sends a pull before it measures.

## First syncs at once

[#616](https://github.com/Hagrid862/Thrustq/issues/616). A workspace seeded with `--issues 50000` (160 MB of JSON for an owner's first sync), the built API on one machine (Apple M3 Ultra, loaded by other work, so read the figures as approximate), PostgreSQL in Docker. While the first syncs run, `GET /api/health` and a pull with a current cursor are each asked every 250 ms. A client told `503` waits the `Retry-After` and asks again.

| | Before, 14 at once | After, 20 at once (20 people) |
| --- | --- | --- |
| First syncs answered `200` | 10; 4 got `500` | 20 (16 `503` answers on the way) |
| The last one done after | 17.6 s | 49.5 s |
| Health, slowest | 7.1 s | 0.65 s |
| Ordinary pull, slowest | 9.3 s, one `500` | 0.70 s |
| API memory, peak | 4.7 GB | 2.1 GB |

The peak follows `FIRST_SYNC_CONCURRENCY` (2 here), not how many ask.

[#629](https://github.com/Hagrid862/Thrustq/issues/629): finished answers wait for their readers in temporary files. A workspace seeded with `--issues 45000` (32 MB compressed for an owner), two built at once, every reader held to 125 kB/s:

| Readers, one answer each | Finished | The last one after | API memory, peak | Temporary files, peak |
| --- | --- | --- | --- | --- |
| 14 | 14 | 269 s | 0.54 GB | 0.43 GB |
| 16 | 16 | 270 s | 0.53 GB | 0.49 GB |
| 14 on the web build from before decision 58 | 14 | 268 s | 0.55 GB | 0.43 GB |

One of them needs about 255 s on its line alone, so none waited long for a turn.

## A large first sync

[#617](https://github.com/Hagrid862/Thrustq/issues/617). The same setup, with Activity added to 1,500,688 entries: 1.7 million rows and 630 MB of JSON.

| One first sync | Before | After, as lines | After, as JSON (a tab from before) |
| --- | --- | --- | --- |
| Answer | `500` (`Invalid string length`) after 6.5 s | `200` in 10.3 s | `200` in 14.2 s |
| API memory, peak | 2.4 GB | 0.48 GB | 0.47 GB |
| Health and an ordinary pull, slowest | 2.8 s | 0.08 s | 0.08 s |

Four at once (two built at a time) peak at 0.51 GB and are done in 32 s. In headless Chromium, through the production web app and its proxy, the answer arrived after 12 s and the whole copy was in IndexedDB after 55 s. A tab that runs the code from before can't read 630 MB of JSON; it can after a reload.

At 50,000 issues with 200,000 Activity entries (160 MB), one first sync now peaks at 0.4 to 0.5 GB instead of 1.0 GB. A small one takes as long as before (the budget spec's 5,000 issues: about 170 ms).

## First sync, second tab and snapshot rows at 50,000 issues

[#610](https://github.com/Hagrid862/Thrustq/issues/610). Measured on 2026-12-23 on the machine of the `desktop` profile, busy with other work (load average 10 to 120 on 28 cores), so read the figures as approximate. The seed with `--issues 50000` (425,000 rows, 163 MB of JSON in the owner's first sync), headless Chromium against the production builds. Three changes: the web shows a download of the whole copy before it writes it to IndexedDB, a tab hands the pulls it applied to the other tabs on its copy, and the database writes each row of a snapshot as JSON from the joins that decide its scope.

| Browser | Before (3 runs) | After (9 runs) |
| --- | --- | --- |
| First sync: navigation to the first issue row | 13.6 to 16.2 s | 3.5 to 9.8 s, about 1 s after the answer is in |
| First sync: the whole copy in IndexedDB | 13.7 to 16.3 s | 12.8 to 19.9 s |
| Second tab, after a pull of the first: a change shows | 6.7 to 7.0 s | 21 to 44 ms (6 runs) |
| Second tab: JavaScript heap, peak and after a collection | 377 and 323 MB | 199 and 198 MB |

The one long task of a first sync, about 1 s while the rows go into the store, is there before and after. The write itself is not faster: until it ends, the pages show the rows but count the device as having no copy, so quick create still asks to wait, and a change made meanwhile is shown at once and queued when the write ends.

| Server, one first sync (median of 7) | Before | After |
| --- | --- | --- |
| API CPU | 2,150 ms | 1,270 ms |
| Database CPU | 1,278 ms | 1,266 ms |
| Whole answer, on loopback | 3.0 s | 2.3 s |
| Activity snapshot statement, shared buffers | 1,007,000 | 205,000 |

The two answers held the same 425,574 lines, value for value. The Activity statement still takes about 0.49 s: it writes 200,000 rows as JSON and sorts them on disk.

## The notification digest scan

The [email digest](setup.md#background-jobs) looks every 5 minutes for the people with a notification that is unread, not yet emailed and 15 minutes to 24 hours old ([#445](https://github.com/Hagrid862/Thrustq/issues/445)). [#500](https://github.com/Hagrid862/Thrustq/issues/500) asked whether that query needs a partial index once unread rows that nobody is emailed about pile up.

**Decision: one partial index, `notification (user_id, emailed_at) where emailed_at is not null` (migration `0026`). No index on the unread rows.**

Measured on 2026-12-22 on PostgreSQL 18 in Docker on the development machine, with 1,000,000 notifications over 90 days (the age at which the cleanup deletes them) for 200 people, 5,000 each: 90 % unread, 90 % `commented` or `status_changed` (in-app only by default), the older `assigned` and `mentioned` ones already emailed. Times are the median `Execution Time` of 5 warm runs of `explain (analyze, buffers)` on the candidate query.

| Index added | 4 candidate rows | 82 candidate rows | Shared buffers, 82 rows |
| --- | --- | --- | --- |
| none | 10.3 ms | 108 ms | 80,665 |
| `(created_at) where read_at is null and emailed_at is null` | 9.1 ms | 107 ms | 80,527 |
| `(user_id, created_at) where read_at is null and emailed_at is null` | 9.7 ms | 104 ms | 80,665 |
| **`(user_id, emailed_at) where emailed_at is not null`** | **4.4 ms** | **4.6 ms** | **2,515** |
| the chosen one and the `(created_at)` one | 4.1 ms | 4.4 ms | 2,377 |

What the plans show:

- **The unread rows do not pile up in the scan.** The 24-hour limit on the age is a range on `notification_created_at_idx`, so the query reads one day of rows (11,000 of the million), however many older ones are unread. The planner does not use the `(user_id, created_at)` index the issue proposed at all. The `(created_at)` one reads 8,800 rows in place of 11,000, saves about 1 ms, takes 17 MB and would be written on every "mark read", so it was not added.
- **The cost was the pause**, "was this person emailed in the last 15 minutes". Without an index on `emailed_at` it read all 5,000 rows of each candidate person, so it grew with the number of people waiting for an email times their history. With the chosen index it is an index-only lookup (about 0.002 ms a person), and the index is 4 MB.
- The first run after a restart, from a cold cache, took about 200 ms without the index.

What this does not show: the in-window part still reads every notification made in the last day, which is right until a day holds far more than the 11,000 measured. No notification preference rows were seeded.

The migration is expand only: the old API runs with the index. `create index` blocks writes to `notification` while it builds (a migration runs in a transaction, so not `concurrently`); on the million rows above that was under 0.2 s. `notification-digest.spec.ts` reads the plan of the real query and fails when it stops using the index.

## The list and Inbox pages, and the push check

[#608](https://github.com/Hagrid862/Thrustq/issues/608): the API's issue list read and sorted every visible issue for each page, the Inbox every notification of the person, and every push every stored result of its client. Migration `0030` gives each its index.

Measured on 2026-12-22 on PostgreSQL 18 in Docker on the development machine: data sets of 50,000 issues in 1 to 40 projects and 30,000 notifications of one person (read, unread and both), and 100,000 stored results of one client. Shared buffers and `Execution Time` of `explain (analyze, buffers)` on the statements the service sends, warm, with cursors from the first page to the last row (list pages of 100, Inbox pages of 50).

| One page | Before | After |
| --- | --- | --- |
| Issue list, each sort and direction, for a person who sees thousands of issues | 860 to 1,830 buffers, 5 to 20 ms | at most 200 buffers, under 0.6 ms |
| Inbox | 520 to 33,000 buffers, up to 45 ms | at most 390 buffers, under 1 ms |
| Push, the check that a client's results are the caller's | 2,143 buffers, 4.0 ms | 6 buffers, 0.02 ms |

Pages and their order are the same before and after: the page and the next cursor of every measured cursor were compared.

- **A page after a cursor is read in stretches** ([`stretches.ts`](../../apps/api/src/issue-api/stretches.ts)): the rows left with the cursor's sort key (in the Inbox, its read or unread group), then, if the page is not full, the rows after them. The obvious `(sort key, id) > (cursor)` is a range of the index too, but Postgres estimates it from the sort key alone. Deep among equal keys (issues without a due date or a priority, read notifications) it expected no rows and picked a plan that read all of them: 24,000 to 150,000 buffers a page.
- **A page-order index holds every issue,** so the planner has to know when a person or a filter reaches only a few of them. The list reads the IDs of the projects first and passes them as values. Without that, a person who sees one small project of old issues cost 50,000 buffers a page (1,800 before #608; 14 with it).
- **A filter on a column can still walk the index** when its few matches are all at the far end of the order: 8 % of the issues in one status, all of them the oldest, took 46,000 buffers and 11 ms.
- **The statement for a sort key can walk the primary key** when most issues have that key. If they are also the oldest ones, it reads through the newer issues: 670 buffers at 50,000 issues (1,730 before).
- **Read notifications that are all older than the unread ones** mislead the estimate deep among them: one cursor read 1,800 buffers at 30,000 notifications (1,400 before), more than the table says.
- **Writes cost more.** An update that moves `updated_at` writes every index of the issue: 5,000 single updates took 310 to 340 ms, and 235 to 245 ms without the five new ones. Marking a notification read writes its indexes too. The seven new indexes took 16 MB.
- **A text search** (`q`) is not helped by these indexes. Since #615 it reads the stored folded texts ([`issue_search`](../architecture/data-model.md#issue_search-comment_search)); since #636 their trigram indexes are kept apart for each workspace ([measurements](api.md#how-fast-it-is)).

**Locks.** A migration runs in a transaction, so no `concurrently`, and every lock is held until the commit. Writes to `issue`, `notification` and the stored results wait while the indexes build; reads of the two tables go on. The writes lock these tables in different orders, and with plain `create index` statements the migration deadlocked with them. So it first takes all the locks or none: the stored results exclusively (every write by a push reads them before it writes, so new ones wait holding nothing), then the two tables without waiting, again every 50 ms for up to 60 seconds. It took under 1 s on 500,000 issues and 30,000 notifications with writers running. `migrate-locks.spec.ts` runs the migrations beside such writes.

- **The old Inbox index stays for now.** Dropping it takes an exclusive lock on `notification`, which deadlocks with a transaction that has read the table and then writes it, as `notification.mark_read` does. Drop it in a later release, in a migration that is applied on its own.
- **Other migrations in the same deploy** commit before this one starts, so it holds none of their locks ([#631](https://github.com/Hagrid862/Thrustq/issues/631), [measured upgrade](release.md#measured-upgrade-under-writes)).
- The migration also analyzes `issue` and `notification`, because an index on an expression has no statistics until then.

`page-order.spec.ts` reads the plans of the real statements and fails when they stop using the indexes or read deep pages by scanning.

## Formatting a description or a comment

A description or a comment holds up to 100,000 characters of Markdown, and how long the parser takes depends on what is in it, not only on its length. So the page only parses what is sure to be quick ([#628](https://github.com/Hagrid862/Thrustq/issues/628), `apps/web/lib/markdown/`):

- **A text of up to 2,000 characters** is parsed on the page, and is formatted in its first draw. So is a longer one the parser was done with within 200 ms before, also after a reload: the browser keeps a hash of such texts (`quick.ts`), never the text, for the person signed in only; sign-out and another account delete them.
- **Any other text** goes to a web worker (`parse.worker.ts`), the shortest first, with 5 seconds for each. When one has kept a worker busy for 500 ms, a second worker takes the others. The text takes its place unseen for up to 300 ms; then it shows as it was typed until the tree is back. When the parser runs out of time, the worker is ended and the text stays as typed.
- **A long text being written** is parsed by the worker when the typing pauses, so it is formatted in the first draw once saved.
- **A tree the page would be slow to build** is not built: more than 300 levels, 60,000 elements, more table cells nobody wrote than the text has characters (and 2,000), 10,000 items in one list, or 500,000 characters of text and addresses (`parse.ts`). The text shows as typed. A text whose tables would need more than 2,000 such cells, within that, is formatted without them.
- **One go of the page is bounded too**: past 100 ms of parsing or about 10,000 elements to draw, the remaining texts come in the turns after.
- **When the worker cannot be loaded** (offline without it, or a tab whose files a deploy replaced), the page parses texts of up to 20,000 characters itself and tries the worker again after 1, 5 and 30 seconds and when the connection returns. A longer text shows as typed until then.

The shell worker keeps the parser's worker for [offline](offline-shell.md) use: it is started with the first text on the page and reports the files it loaded, and after a deploy the shell worker fetches them ahead.

Measured on 2026-12-23 in Chromium (production build, Apple Silicon): a 58,000-character document with headings, lists and tables shows formatted 0.2 s after its place appears, and in the first draw after a reload or a save. With 60 comments on one issue, including ones that make large tables, the longest task of the page is under 150 ms.

## A long Activity

An issue's Activity has no paging: a comment or an entry that was never drawn could not be found with the browser's search or read by a screen reader. What keeps a thread of thousands usable ([#610](https://github.com/Hagrid862/Thrustq/issues/610), `apps/web/components/issue-comments.tsx`):

- **One list, and a row that changes place is moved, not made anew.** An edit that is open keeps its text, focus, caret and undo history, however the thread is reordered. Do not group the rows into elements of their own: a row that moved from one group to another would be made anew.
- **A row follows neither the clock nor the sync status as a whole**: it is drawn again when the words of its time change, or when sync stops.
- **The browser lays each row out on its own** (CSS `contain`), so a new or changed row does not cost the whole list. A comment keeps its containment while it is edited, as starting or ending it costs a layout of the list; the edited one is raised, so the `@` picker reaches over the rows below.
- **A long thread goes into the page in steps**: the oldest 100 rows and the newest 50 at once, then 200 at a time, with `aria-busy` on the list until the last is in. Rows of a later step go in above what the person may be reading, and the browser's scroll anchoring holds that still; a browser without it (`overflow-anchor`: Safari and iOS before 27) draws every row at once instead, as moving the page by script fought the person's own scrolling there. A kept edit of this thread that is coming back after a reload draws every row at once.

Measured on 2026-12-23 in headless Chromium against the production build, one issue with 1,000 comments and 3,000 other entries (about 4,000 rows), on an Apple M3 Ultra that was busy with other work (load average 8 to 45), so read the times as approximate. `4x` is the CPU slowed 4 times. Medians of 3 alternating runs, in milliseconds.

| What | `dev` | Now | `dev`, 4x | Now, 4x |
| --- | --- | --- | --- | --- |
| Add a comment (`⌘Enter`) to the next paint | 76 | 23 | 460 | 112 |
| Its longest task | 61 | under 50 | 344 | 60 |
| Open the editor of a comment | 31 | 23 | 156 | 80 |
| Save an edited comment | 36 | 25 | 526 | 120 |
| A key in the comment box to the next paint | 14 | 14 | 37 | 25 |
| Reload: the first comment in the document | 660 | 510 | 1,340 | 820 |
| Reload: every row in and painted | 810 | 950 | 1,990 | 3,130 |
| Reload: the longest task | 196 | under 50 | 642 | 133 |
| A fast scroll with the wheel, 95th percentile frame | 22 | 22 | 44 | 48 |

**The cost is the time until the last row is in**: the steps let the page answer in between, and on a slow CPU they take about a second longer in total. Until then the browser's search does not find the rows still to come. `content-visibility: auto` would make adds and scrolling cheaper still, but is not used: rows the browser had never laid out were missing from an accessibility tree switched on after the load, and scrolling up over them moved the page.

In Chromium and WebKit 27, driven by Playwright: the browser's `find` reaches a comment off screen; once every row is in, scrolling up from the bottom moves the rows by what was scrolled and no more; the comment box stays on screen when the person jumps to the bottom, or picks "Comment" from `⌘K`, while rows are still arriving, and a row being read above it stays where it is, as does a comment whose editor is opened then; an open edit keeps its text field, focus and caret while a waiting comment gets the server's time and changes place; the `@` picker of an edited comment is drawn over the rows below. Chromium's accessibility tree, switched on after the load, lists every row. WebKit 26 (no scroll anchoring) draws every row at once, and what is on screen moves there as it does on `dev`. A real screen reader, the find bar itself, Safari and Firefox were not tried.

Two limits while rows are still arriving. The room kept for rows still to come is left out of scroll anchoring, so that the browser holds a row on screen below it; a screen that shows only that room has no row to hold, stays as far from the top, and ends further from the newest rows than where the person scrolled to (about 15,000 px in the thread above), as rows are taller than the room they were given. In WebKit 27, fast scrolling with the wheel can still overshoot by thousands of px, or lose turns and leave the page short of where it was sent.

## Two statuses in a category

A team can have several statuses of one type ([statuses](../product/statuses.md)). With one, the list and the board group by the store's index and read no issue. With two or more, they also read the `status_id` of every issue of the category, so their grouping grows with the issues ([#810](https://github.com/Hagrid862/Thrustq/issues/810)).

Measured on 2026-12-24 with `apps/web/lib/display/team-status-budget.test.ts` (the grouping alone, in Node on an Apple M3 Ultra, the fastest of 15 runs, two statuses in every category, ordered by priority):

| Grouping | 1,000 issues | 10,000 issues | 10,000 issues, one status |
| --- | --- | --- | --- |
| List | 0.32 ms | 3.45 ms | 0.03 ms |
| Board | 0.33 ms | 3.32 ms | 0.03 ms |

At 10,000 issues it is a few milliseconds each time the groups are worked out, far under the 100 ms of criterion 7, so nothing is cached for it. Only the selector was measured: the drawing of the rows is the same with one status or two, as the page draws only the rows in view. The test fails when the time grows faster than the issues do.

## Bundle budget

The web app is a client for a local database, so the JavaScript people download is most of its start-up cost. CI checks it on every pull request and fails when it grows past the budget, so growth is seen when it happens and not at the end.

```bash
pnpm build          # next build, in apps/web
pnpm bundle-size    # measures .next and compares it with apps/web/bundle-budget.json
```

`pnpm check` runs both. In CI the step is "The JavaScript bundle stays within its budget", right after the build. The command prints a table, and on failure it names each number that is over:

```
Client JavaScript, gzip (budget in bundle-budget.json)
  shared by every page     168.6 kB   budget   185.0 kB
  largest chunk             72.1 kB   budget    80.0 kB
  all client JavaScript    754.3 kB   budget   900.0 kB
  first load of a route, budget 565.0 kB each:
    /[workspace]/issue/[issue]                   479.9 kB
    …
```

### What is measured

All sizes are **gzip level 9 bytes** of the files the browser downloads, read from the finished build in `apps/web/.next` (`scripts/bundle-size.ts`). They do not depend on the machine, only on the code, the dependencies and the Next.js version.

| Number | What it adds up | Why |
| --- | --- | --- |
| `shared` | The polyfill and main chunks in `build-manifest.json`: loaded by every page | A growing runtime hurts every screen |
| `route` | For each route, the shared files plus the chunks of the root layout and of the page (its `page_client-reference-manifest.js`), each file once. The limit is for **every** route, so the largest is the one that counts | The first visit to a screen |
| `total` | Every `.js` file in `.next/static/chunks`, less those only the `/dev/*` pages can load | The whole app, including lazy chunks nobody loads at once |
| `chunk` | The largest single file | A big dependency landing in one chunk |

The `/dev/*` pages (design catalogue, test boards) and the error pages are left out of `route`: nobody loads them. Source maps are not JavaScript the browser downloads, so they are not counted.

The build gives the `/dev/*` pages their own copies of code that is split off, so `total` leaves out a chunk only when a `/dev/*` page can load it **and** no other page can: not in its first load, not as one of its client components and not through a lazy `import()`, however deep (the script follows the file names a chunk lists). A chunk a `/dev/*` page shares with a real one is counted, and so is a chunk no page names. `scripts/bundle-size.test.ts` holds this.

### The budget

`apps/web/bundle-budget.json`, in bytes. Set on 2026-12-13 about 10 % above what the build measured that day, so ordinary work fits and a real jump does not. On 2026-12-16 `total` was raised from 780 kB to 860 kB: the app had grown from 704.5 kB to 780.6 kB with the post-MVP screens (notifications, cycles, filters v2, sub-issues, relations) and the check failed on `dev` itself. The new limit is again about 10 % above the measurement; `shared`, `route` and `chunk` were left as they were (168.5 kB, 513.5 kB and 71.9 kB measured). Since 2026-12-22 ([#609](https://github.com/Hagrid862/Thrustq/issues/609)) `total` leaves out what only the `/dev/*` pages load, and the limit stayed at 860 kB. Splitting the board into its own chunk had taken the whole build from 854.1 kB to about 906 kB, all but 3 kB of it in the copies the `/dev/*` pages get; what people can download went from 751.6 kB to 754.3 kB. On 2026-12-23 `total` was raised from 860 kB to 900 kB: the next features took it to 860.7 kB and the check failed on `dev` itself ([#730](https://github.com/Hagrid862/Thrustq/pull/730)). The new limit is only about 4 % above the measurement; `shared`, `route` and `chunk` were left as they were. On 2026-12-24 `total` was raised from 900 kB to 1000 kB (1,024,000 B): the search page with project search, recent searches and find in view ([#706](https://github.com/Hagrid862/Thrustq/issues/706)), on top of the filter groups and the new filter fields, takes it to about 914 kB, from 884.2 kB on `dev`. The new limit is about 9 % above that; `shared`, `route` and `chunk` were left as they were. The same change took the issue page over `route` (540.8 kB, from 538.1 kB on `dev`), so the invite dialog is now loaded when it is first opened. Also on 2026-12-24, `route` was raised from 540 kB to 565 kB (578,560 B): the issue page was at 539.2 kB on `dev`, 0.8 kB under the limit, and the issue lifecycle actions ([#697](https://github.com/Hagrid862/Thrustq/issues/697): delete, archive and duplicate in the page's menu, `⌘K` and the shortcuts) take it to 542.9 kB, with label groups adding about 0.7 kB more. The new limit is about 4 % above that; `shared`, `total` and `chunk` were left as they were. A third change that day raised `total` from 1000 kB to 1100 kB (1,126,400 B): `dev` with the CSV export and import ([#712](https://github.com/Hagrid862/Thrustq/issues/712)) was at about 990 kB and Insights and dashboards ([#711](https://github.com/Hagrid862/Thrustq/issues/711)) add about 14 kB, so the two do not fit together. The new limit is about 10 % above them; `shared`, `route` and `chunk` were left as they were. Also on 2026-12-24, `route` was raised from 565 kB to 575 kB (588,800 B): the issue page was at 564.9 kB on `dev`, 0.1 kB under the limit, and the integrations ([#707](https://github.com/Hagrid862/Thrustq/issues/707): the GitLab name in Activity and the "Integrations" menu entry) take it to 565.0 kB. `shared`, `total` and `chunk` were left as they were. The same day `route` was raised once more, from 575 kB to 590 kB (604,160 B), for team statuses ([#714](https://github.com/Hagrid862/Thrustq/issues/714)): the synced rows and their store, then the team's names and colors on the page's status icon, picker, menus and Activity, add about 1.8 kB to the issue page (566.7 kB measured before the integrations were merged in). The new limit is about 4 % above that; `shared`, `total` and `chunk` were left as they were. A fourth change that day raised `total` from 1100 kB to 1200 kB (1,228,800 B): `dev` was at 1092.7 kB, and triage and SLA ([#708](https://github.com/Hagrid862/Thrustq/issues/708): the queue page, the team's settings, the SLA badges and the offline changes) add 16.3 kB, which takes it to 1109.0 kB. The new limit is about 8 % above that; `shared`, `route` and `chunk` were left as they were (the issue page grew by 3.8 kB, to 573.6 kB).

On 2026-12-24 the parity work was paid back and **all four limits were lowered** ([#774](https://github.com/Hagrid862/Thrustq/issues/774)), to a little above what the build then measured: `shared` 185 to 175 kB, `route` 590 to 575 kB, `total` 1200 to 1140 kB, `chunk` 80 to 76 kB. The room left is 1 to 5 %, not the 10 % of earlier days. The issue page went from 585.5 to 568.3 kB, the other list pages from about 549 to 539 kB, and `total` from 1156.8 to 1121.7 kB. The later figures are with the initiative and document screens of [#814](https://github.com/Hagrid862/Thrustq/pull/814) and [#816](https://github.com/Hagrid862/Thrustq/pull/816) merged in, which the earlier ones are without:

On 2026-12-29, on the redesign's integration branch (`redesign/lurt`), `route` was raised from 575 to 624 kB (638,976 B) and `total` from 1140 to 1218 kB (1,247,232 B): the parts of Lurt a page uses come on top of Base UI. Both are only about 0.1 % above what CI measured, and the owner decides on them before the branch goes to `dev`. `shared` and `chunk` were left as they were.

The same day, the redesign of the writing surfaces raised `route` from 624 to 629 kB (644,096 B) and `total` from 1218 to 1232 kB (1,261,568 B). The issue page takes Lurt's `TagGroup` for reactions and its `CollapsiblePanel` for a resolved thread, and measures 628.1 kB in CI; all client JavaScript grew to 1230.4 kB. A local build on macOS measures about 2 and 4 kB less, so set these from CI. The issue lists and the board ([#841](https://github.com/Hagrid862/Thrustq/pull/841)) then raised `total` to 1235 kB (1,264,640 B), for the motion of groups, filter chips and board columns: they add about 4 kB.

Also that day, the creation dialogs and pickers ([#842](https://github.com/Hagrid862/Thrustq/pull/842)) raised `route` to 635 kB (650,240 B) and `total` to 1283 kB (1,313,792 B), on top of the lists and the board. Lurt's date picker (a typed date and a themed calendar, in place of the browser's own) takes about 44 kB of `total`, in dialogs that are fetched or opened on demand. About 3 kB of the issue page comes with it and with the motion of the create form. The time of a reminder is still the browser's own field: Lurt's `TimeField` would have added 29 kB more.

The redesign of the issue page ([#844](https://github.com/Hagrid862/Thrustq/pull/844)) raised `route` to 636 kB (651,264 B) and `total` to 1284 kB (1,314,816 B): the header bars of its blocks and the rows that fold in and out add about 1 kB to each.

The simple list pages ([#847](https://github.com/Hagrid862/Thrustq/pull/847)) raised `total` from 1284 to 1296 kB (1,327,104 B), and no route's first load by more than about 1 kB. Little of it is new code: the rows' motion, the filter chips and the projects' phone rows add about 1 kB on their own (1279.1 kB in a local build). Together with the issue page's redesign the build splits the chunks differently, and the small modules the list pages share (`use-list-motion`, `list-heading`) are repeated in each page's chunk, which counts in `total` and is not loaded twice by anyone.

The pages built on issue lists ([#846](https://github.com/Hagrid862/Thrustq/pull/846)) raised `total` to 1298 kB (1,329,152 B): the project overview's tile and rows, and what opens and folds on those pages, add about 1.7 kB.

The redesign of the settings pages ([#849](https://github.com/Hagrid862/Thrustq/pull/849)) raised `total` to 1307 kB (1,338,368 B): their rows that come, go and fold, and the dialogs that stay until they have closed, add about 9 kB across the settings routes. `route` did not need to move.

The documents ([#843](https://github.com/Hagrid862/Thrustq/pull/843)) raised `total` from 1307 to 1311 kB (1,342,464 B): dialogs that close with motion, and rows that come and go. In CI they took it from 1283.4 to 1287.1 kB before #846, #847 and #849 were merged in. `route` was left as it was.

The redesign of the pages outside the shell ([#845](https://github.com/Hagrid862/Thrustq/pull/845)) then raised `total` to 1316 kB (1,347,584 B): all client JavaScript grew by about 5 kB, as each of its routes takes its own copy of the step transition and the card. The issue page grew by 0.6 kB and stays under `route`.

The command menu on Lurt's `CommandPalette` ([#850](https://github.com/Hagrid862/Thrustq/pull/850)) raised `route` to 639 kB (654,336 B): it adds about 3 kB to the issue page. `total` fell by about 17 kB, as the chunks split differently again, and its limit was left as it was.

The planning pages ([#851](https://github.com/Hagrid862/Thrustq/pull/851)) raised `total` from 1316 to 1345 kB (1,377,280 B) and `route` from 639 to 643 kB (658,432 B). Lurt's `LineChart` (the burn-up of a cycle and of Insights, in place of our own SVG) and its `Select` take most of the 43 kB that `total` grew by, to 1338.6 kB in a local build. The issue page has nothing new, but with `Select` on the initiative page the build groups the modules it shares with the pickers differently, which adds about 3 kB there (639.7 kB in a local build). CI measures about 2 kB more for `route` and 4 kB more for `total`.

The redesign of Insights and the dashboards ([#852](https://github.com/Hagrid862/Thrustq/pull/852)) added 47 kB to `total` and 4 kB to `route` on top of that: 1392 kB (1,425,408 B) and 647 kB (662,528 B). It brings Lurt's bar and scatter charts, `Collapsible` and table; its `Select` was already there with the planning pages, so both together measure less than the two raises: 1377.2 kB of client JavaScript and 639.7 kB for the issue page in a local build. `/[workspace]/insights` loads 607.1 kB. `shared` and `chunk` did not change.

The component catalog (`/dev/components`, [#853](https://github.com/Hagrid862/Thrustq/pull/853)) redrawn on Lurt then added 38 kB to `total`: 1430 kB (1,464,320 B). A local build goes from 1377.2 to 1418.2 kB. What people load barely changes: `shared` is as it was, the largest route grows by 0.5 kB to 640.2 kB, and the limit of `route` stays. The catalog imports the app's shared parts, so the build splits them into more chunks, and most of those are named by no manifest, which the script counts.

The final pass over the redesign raised `total` once more, to 1445 kB (1,479,680 B): a project's overview got Lurt's `Select` and date picker, which the build gives to its page in chunks of its own. A local build goes from 1418.2 to 1432.3 kB; that page loads 602.9 kB, and the largest route stays at 640.2 kB.

Taking every form field from Lurt then raised `route` from 647 to 675 kB (691,200 B) and `total` from 1445 to 1550 kB (1,587,200 B). `DatePicker`, `TimeField`, `TagsInput`, `FileUpload`, `PictureField` and `EditableTitle` replace the browser's own controls and our look-alikes, and the date picker is now part of the first load of the pages that show a date: the due date of an issue, and the filters of the lists. In a local build the largest route goes from 640.2 to 669.2 kB and all client JavaScript from 1432.3 to 1541.2 kB. `shared` (168.9 kB) and `chunk` (72.2 kB) stay within their limits.

Ten reworked pages (the list of settings, the issue beside the triage queue, progress tiles, the inbox by day) then raised `total` to 1565 kB (1,602,560 B): a local build goes from 1541.2 to 1552.6 kB. The other limits stay.

Moving Labels, Templates and Teams into the settings, with Appearance and Keyboard shortcuts as pages, made the build split the chunks differently. In a local build all client JavaScript went from 1552.6 down to 1520.5 kB, and the largest route from 669.2 up to 688.0 kB. `route` is raised from 675 to 695 kB (711,680 B); the other limits stay.

| Change | Effect |
| --- | --- |
| `@thrustq/shared` says it has no side effects (`sideEffects: false`), so the build drops the modules a page doesn't use. A module of it that does something on import must be listed there | about 4.5 kB off every first load; `total` grew by about 16 kB, as the chunks split differently |
| `lib/markdown/gfm.ts` instead of `remark-gfm`, which brings the Markdown serializer the app never calls | 7.2 kB off the issue page |
| The create project and create team dialogs are fetched after the shell is drawn ([below](#kept-out-of-a-first-load)) | about 6 kB off the pages of a workspace |
| The workspace layout imports `components/shell-kit.ts`, so the header, the content card, the empty state and the list's skeleton are in its chunks once, not copied into each page's | about 69 kB off `total` |

Tried and left alone: `experimental.turbopackChunking`. The one setting that lowered `total` (to 979 kB) added about 26 kB to every first load.

| Number | Measured | Budget |
| --- | --- | --- |
| `shared` | 168.9 kB (2026-12-24) | 175 kB (179,200 B) |
| `route` | about 690 kB in CI, estimated (2026-12-30, 688.0 kB in a local build), `/[workspace]/issue/[issue]` | 695 kB (711,680 B) |
| `total` | about 1524 kB in CI, estimated (2026-12-30, 1520.5 kB in a local build) | 1565 kB (1,602,560 B) |
| `chunk` | 72.2 kB (2026-12-24) | 76 kB (77,824 B) |

The routes that sit well under the limit (the sign-in screens load 237 to 261 kB, measured 2027-01-02) share it, so a growth on those screens is caught only when it is large. The route limit is one number on purpose; a per-route table can come when a route has a reason for its own limit.

### Kept out of a first load

Only the issue view has the Markdown renderer in its first load ([#609](https://github.com/Hagrid862/Thrustq/issues/609)). The one `route` budget has room enough to let any of these slip back, so `components/lazy-bundles.test.ts` follows the static imports from every page and layout of `app/`, and fails when one of them reaches something kept out of it.

| What | Who gets it | How |
| --- | --- | --- |
| The Markdown renderer (`react-markdown`, `remark-parse`, the GFM extensions) | The issue view, in its first load | `MarkdownEditor` does not import it: a host that wants Write / Preview passes `preview={MentionMarkdown}`. The editor itself (the text field) stays in quick create's first load, so typing works at once and offline |
| The Markdown renderer on the project overview | Whoever opens an overview with a description or an update | `components/lazy-markdown.tsx` (`import()` of `MentionMarkdown`). Until it is there, and when it can't be fetched, the text shows as typed; the connection coming back tries again |
| The code highlighter (`lib/markdown/highlight.ts`) and the emoji list (`lib/editor/emoji-data.ts`, about 15 kB) ([#698](https://github.com/Hagrid862/Thrustq/issues/698)) | Whoever opens a text with fenced code in a language it knows, or types `:` and two letters | `import()` in `components/code-block.tsx` and `lib/editor/emoji.ts`. Without them (offline before they were fetched) the code is plain and the `:` list does not open |
| The board and its drag library (`IssueBoard`, `@dnd-kit`; 38 kB) | Whoever opens a page with the List / Board switch, right after it is drawn (phone web has no board and fetches none) | `components/lazy-issue-board.tsx`. The switch fetches it at once, so the shell worker has it for offline ([offline-shell.md](offline-shell.md)). A load that fails is tried again after 1, 5 and 30 seconds and when the connection returns. The board's place says so and offers Try again. It never reloads the page, which could take text typed in a dialog over it; where only a reload helps (a new build), the message asks the person for one |
| The local database and the sync engine (Dexie, `lib/sync`) on the sign-in pages | Someone who opens `/sign-in` while signed in | `lib/auth/check-signed-in.ts` asks `GET /api/auth/me` first and only with a session loads `lib/auth/session-gate.tsx`, which asks again and does the usual check. A signed-out visitor never fetches it: 79 kB off `/sign-in` (340 to 261 kB) |
| The invite dialog ([#706](https://github.com/Hagrid862/Thrustq/issues/706)) | An owner who opens it | `components/lazy-invite-dialog.tsx`. Inviting needs a connection anyway. A load that fails closes it and says so; the next try starts over |
| The create project and create team dialogs ([#774](https://github.com/Hagrid862/Thrustq/issues/774)) | Everyone, right after the button or command that opens one is drawn | `components/lazy-create-dialogs.tsx`, on `components/use-lazy-dialog.ts` (the invite dialog's too). Fetched ahead, so they open at once; a fetch that fails is tried again when the dialog is opened or the connection returns. Creating needs a connection anyway, and a form kept across a reload is forgotten only once its dialog can be drawn |

The parser's worker ([below](#formatting-a-description-or-a-comment)) has a copy of the parser and the table of named characters of its own, in chunks no route loads: about 27 kB of `total`.

### The stylesheet

There is one stylesheet for all pages, and no budget for it yet. Lurt's `theme.css` tells Tailwind to read every component of the library, so the app imports `styles/generated/lurt.css` instead: the same styles, reading only the folders of the components the app imports and of what those import (`apps/web/scripts/lurt-css.ts`). That took the CSS of a page from about 56 to 48 kB (gzip). After importing a Lurt component the app did not use before, run `pnpm --filter @thrustq/web lurt-css` and commit the file; the web build and `scripts/lurt-css.test.ts` fail while it is stale.

### When it fails

1. Run `pnpm build && pnpm bundle-size` and read which number is over, and by how much.
2. Look for what grew. A new dependency is the usual cause: check what it adds (`pnpm why <name>`, and the chunk named in the output). Prefer a lazy `import()` for code that a screen needs only after an action (a dialog, an editor, a preview), and a smaller library over a bigger one.
3. If the growth is the point of the change and worth its size, **raise the budget in the same pull request**: edit the number in `apps/web/bundle-budget.json`, and write why in the description (what grew, by how many kB, why it is worth it). Update the table above. The budget is not a wall; it makes a decision visible to the reviewer.

Lowering the budget when the app shrinks is welcome and just as easy.

### Known limits

- The numbers come from the Turbopack build (`next build` in Next.js 16). If Next.js changes the manifest files the script reads, `pnpm bundle-size` fails with an error instead of passing; fix the script then (`scripts/bundle-size.test.ts` has a fixture of the format).
- It measures what is downloaded, not what the browser spends running it. Start-up time on a slow phone is a different measurement and has none yet.
