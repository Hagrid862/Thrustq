# Offline shell: reload without a connection

> Issue: [#457](https://github.com/Hagrid862/Thrustq/issues/457) · Part of [#416](https://github.com/Hagrid862/Thrustq/issues/416) · Found by [#216](https://github.com/Hagrid862/Thrustq/issues/216) · Model: [ADR 0002](../architecture/decisions/0002-offline-and-sync-model.md) (D11, point 3 of the access-loss guarantee, upgrades)

The local copy keeps the app working through a connection drop. A **service worker** (`/sw.js`) adds the small part that was missing: a reload or a new tab while offline opens the app you already had open, and the lists read the local copy. Full long-term offline (a first visit offline, routes you never opened) is still later (D11).

## What it does

| Request | What the worker does |
| --- | --- |
| A page of a workspace (`/{slug}/…`, a navigation) | **Network first.** Online, the server's answer is the answer, and a copy is kept. Only when the network fails, the kept copy of this address is served. A page that was never opened gets a **redirect (302) to the kept `/{slug}/my-issues`** of the same workspace, if there is one; the redirected navigation is then answered from the cache, so the address matches the page. (Serving the start page's HTML under the other address would not work: the app takes the address as given and does not route on, so it would show My issues under the wrong URL.) |
| The start of the installed app (`/`, a navigation) | **Network first.** Online, the server's page is the answer, and it sends the person on to their workspace in the browser. When the network fails, a redirect to the start page (`/{slug}/my-issues`) kept last (a tab that reports moves that of its own workspace there), so an [installed app](setup.md#installable-web-app) opens offline. `/` itself is never kept. |
| A built file (`/_next/static/…`) | **Cache first.** The file name has a hash, so a kept file is always the right one. |
| Everything else: `/api/*`, the RSC fetches of client navigations, `/_next/image`, writes, other origins, `/sign-in`, `/invite`, `/unsubscribe`, `/dev`, `/{slug}` (it redirects) | **Not answered by the worker.** The request goes to the network as if there was no worker. |

Nothing the API says is ever in a cache: the worker does not see `/api/*` at all (no `respondWith`), so a sync request fails offline exactly as before, and the sync indicator shows the offline state.

The worker keeps at most 60 pages (the oldest go first) and the built files it has seen, in a cache named `thrustq-shell-<build>`. A page is replaced only once the new one is stored, so a full disk leaves the old one. The cache is only a help: when CacheStorage fails, requests go to the network as without a worker.

## The first visit

A worker does not see the files its own first page loaded. So after the session is confirmed, `SessionGate` calls `registerShellWorker` (`lib/offline/register.ts`), which registers the worker and, once it is active, posts the page's address and the `/_next/static/` files it loaded (from the resource timing entries) to it. The worker fetches the page and keeps the lot. A file still on its way at that moment is in neither list, so the page tells the worker about it when it arrives (a `PerformanceObserver`, for files no worker answered). What the [Markdown parser's web worker](performance.md#formatting-a-description-or-a-comment) loads is in no list of the page, so the parser reports those files itself (`keepFiles`).

The worker also keeps **the board's code**, which is [loaded on demand](performance.md#kept-out-of-a-first-load), so no page's HTML names it and no page has to have loaded it. `/sw.js` tells the worker which built files hold the board (the ones with its `data-board-code` attribute, `lib/offline/board-chunks.ts`), and in the scripts a page names the worker fetches every `static/chunks/…` list of the bundler's loader that has one of them. It keeps the files of the [Markdown parser's web worker](performance.md#formatting-a-description-or-a-comment) the same way (`lib/offline/web-worker-files.ts`), on phone web too, so long texts are formatted offline after a deploy. Nothing else loaded on demand is fetched ahead (the error tracker's code least of all: offline it has nothing to send to), and on phone web, which has no board, the page says so and none is fetched. After that, every online load of a page of a workspace refreshes its kept copy by itself. Signed-out visitors, people in no workspace and development builds (`next dev`: hot reloading and a kept page fight) register nothing.

A built file is kept only when the answer is a `200` that was not redirected and is not HTML, so a page a host or a proxy sends in a file's place is not kept as that file.

A web worker's entry script is answered with a response that has no address of its own. The bundler's loader passes the worker its settings in the `#…` of that address, and an answer from the cache would lose it.

## The nonce and the kept page

The pages are rendered per request, and each response carries `Content-Security-Policy: script-src 'self' 'nonce-X' 'strict-dynamic'` and the same `X` on its scripts and styles ([Security headers](setup.md#security-headers)). The worker keeps the **whole response, headers included**, and serves it as it is: the page and the policy it came with name the same nonce, so the browser runs exactly the scripts the page had. Nothing is rewritten and nothing is added to the policy for the page: `unsafe-inline` is not needed.

What it costs: a kept page replays one nonce on each offline load, until the next online load replaces it. The nonce protects against markup an attacker injects without being able to read the page. A kept page holds no data of the person (the pages "hold no data of their own": the list is drawn from the local database in the browser), and the cache is the person's own, on their device, so the replayed nonce gives an attacker nothing they could not already read. An online load always gets a fresh nonce from the server (network first, never stale-while-revalidate).

The policy is **unchanged**. `worker-src` falls back to `script-src`, and with `'strict-dynamic'` a browser ignores `'self'` there; Chromium still loads `/sw.js` (the E2E tests check that no violation is reported), but Firefox and Safari were not tried. If one of them blocks it, the fix is `worker-src 'self'` in `lib/security-headers.ts`, which allows only same-origin workers.

What a kept page holds: the rendered shell of the address (the workspace slug, the page's route, the sidebar width and state from the cookies) and the scripts' references. No session, no issue, no comment, no name or email. The pages are the same for a signed-out visitor.

## A new deploy

- `/sw.js` is a route (`app/sw.js/route.ts`), not a file in `public/`: its text carries the build's ID (`.next/BUILD_ID`), so the browser, which compares the script byte for byte, sees a new worker with each build. It is sent `Cache-Control: no-cache` and registered with `updateViaCache: 'none'`.
- The new worker calls `skipWaiting()` at install and, at activation, claims the open pages. The cache of a build holds that build's pages and files together, and the worker answers from its own cache only.
- The new cache starts empty, and the first load after a deploy went through the old worker. So a page whose worker is replaced (`controllerchange`) **tells the new one what it told the old one** (`lib/offline/register.ts`), and the worker keeps the page together with the files its HTML names, also when the tab still runs the old build. No page of the old build is ever served offline after the new worker took over: its code must not meet a local database the new build may have upgraded. A connection that drops before the page is kept leaves no offline page until the next online load.
- **What opened offline before opens again** (#601). Once a page reports, the new worker reads the addresses in every other `thrustq-shell-*` cache (only the addresses), fetches from the network the start page of each of those workspaces and the 10 newest addresses, with the files their HTML names, and then deletes those caches (no other cache). The list is the old caches themselves, so it does not matter that the report can arrive before the worker activates, or that the browser stops the worker in between. When a request for a page or one of those files fails, or the server answers with a `5xx`, the next report tries again. Until then only the newest of those caches stays (the addresses of older ones are noted in `thrustq-shell-dropped`), and after 5 such reports over at least a day the worker stops trying and deletes it. A file that can't be stored for lack of room does not count: the previous cache is what takes it.
- **Before the new worker is there**, the old one still holds the old build's pages. So when a page resets the local database for another schema or protocol version, it first takes every kept page but its own out of the shell (`dropOtherPages`, the built files stay): an offline reload can't open an old page that would reset the database again. It notes the addresses it took out as empty entries in `thrustq-shell-dropped`, which no worker answers from, so the new worker fetches them like the rest.
- An online load always reaches the server (network first), so after a deploy **the next online load uses the new build**; the kept pages are replaced as they are visited.
- Offline, the old build is what is shown until the new worker takes over. When the connection returns, the first sync with the old code gets the answer of ADR 0002: the server supports the current and the previous protocol version, and an older client gets `upgrade_required`, on which the web **reloads once** (`lib/sync/upgrade.ts`). That reload is a navigation, the network answers it, and it brings the new build. It cannot be answered from the cache, because the cache is used only when the network fails. So an old shell never keeps syncing with a newer API than ADR 0002 allows.

## Web push

The same worker shows [web push](setup.md#web-push) messages (#704). On `push` it shows a notification with the `title`, `body` and `tag` the API sent (a plain "Thrustq" one when the message can't be read, since a browser may take the permission from a site whose push shows nothing). On `notificationclick` it brings forward a window already at that address, else opens a new one, and only for an address of its own origin. Neither touches a cache. Turning push on waits for the worker, so it works where the worker is registered: production builds.

## Sign-out

`signOut` (`lib/auth/sign-out.ts`) deletes the whole local database and then calls `removeShell`: it turns this browser's push subscription off and **unregisters the worker and deletes every `thrustq-shell-*` cache**, before it ends the session and also when that fails offline. The worker goes first, because one that still controlled the sign-in screen would keep that page's built files again. The sign-in page itself is never kept, so offline after a sign-out nothing opens. Another tab that hears the sign-out goes to sign-in; the caches and the registration are shared by the browser, so there is nothing more for it to delete. The next sign-in registers the worker again.

## Tests

- **Unit** (`lib/offline/*.test.ts`): which addresses are kept (and that the worker gets the reserved slugs as the addresses that are not a workspace; `lib/routes.test.ts` fails when a top-level page of `app/` is not reserved), network first and the fallback, headers of a kept page unchanged, no redirect, error or non-HTML page kept, the API and RSC requests not answered, the 60-page limit, the warm message, install and activation, the old addresses fetched again (whether the report or the activation comes first) and the old caches dropped then, others kept, dropping the other pages after a schema reset (`lib/sync/start.test.ts`), the script run alone in an empty scope (it must stay self-contained). `sign-out.test.ts` and `session-gate.test.tsx` cover the two call sites, `security-headers.test.ts` the matcher and the policy.
- **E2E** (`apps/e2e/tests/offline-reload.spec.ts`, on the production images): a person on a loaded page goes offline, changes an issue, reloads and sees the list with the change, comes back online and the other person has it; a new tab opens a kept page offline, and an address never opened ends on the start page with its address and heading (the redirect, checked in Chromium); no answer of the API is in the cache; sign-out deletes the shell, and offline the address no longer opens; no Content Security Policy violation in any of them.
- **Not tested end to end: a new deploy.** It needs two builds of the web image. The unit tests cover the parts (a new build has a new cache name, activation drops the old one, the replaced worker's pages tell the new one, a page is never served from the cache while the network answers).

## Adding to it

- A **new top-level page that is not a workspace** (a folder in `app/` next to `sign-in` or `invite`) must be added to `RESERVED_WORKSPACE_SLUGS` (`packages/shared/src/organization.ts`), or its address, which may carry a token, would be kept and a workspace could take it. `apps/web/lib/routes.test.ts` fails until it is.
- The worker is one self-contained function (`lib/offline/worker.ts`): its text is served. It may not import anything or use a constant from the file; the test that runs the script alone catches that. Change its behaviour and the build ID in the script changes with the next build, which is what updates the worker.
- Keep `/api/*` out. If a later feature wants a read cache for the API, it belongs to the local database, not to this worker (ADR 0002).

## Open points

Written in the pull request of #457; the product's owner decides:

- Whether **removal from the workspace** (a `404` from sync, which deletes the local database) should also delete the kept shell. ADR 0002 names sign-out only, so only sign-out does.
- **Firefox and Safari** were not tried (the E2E suite is Chromium): see the note on `worker-src` above.
- **Offline only for pages already opened.** A first visit offline, and an address never opened in this browser, do not work; an unvisited address of a workspace that has its start page kept is redirected to that start page (not to the page asked for).
- **The board's code is found by its attribute and the loader's lists** (`static/chunks/…`). A bundler that writes those another way would leave the board out; only a run with two real builds shows that (`lib/offline/worker.test.ts` uses the loader's text). Another lazy chunk the app gains is not fetched ahead unless it gets the same treatment.
- A tab left open on the old build **loses its lazy chunks** when the new worker takes over, if the server no longer has them either (the same as a deploy without a worker; Next.js reloads the page on a failed chunk).
- **The server answering `502`/`503` during a deploy** shows the error, not the kept page: the cache is used when the request fails, not when the server answers. Falling back on a gateway error would show the old shell while a deploy runs.
