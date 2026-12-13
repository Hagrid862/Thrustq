# Performance

> Issues: [#139](https://github.com/Hagrid862/Thrustq/issues/139) (umbrella), [#221](https://github.com/Hagrid862/Thrustq/issues/221) (bundle budget). The criteria are 6 and 7 of the [MVP success criteria](../product/mvp-scope.md#success-criteria).

## Bundle budget

The web app is a client for a local database, so the JavaScript people download is most of its start-up cost. CI checks it on every pull request and fails when it grows past the budget, so growth is seen when it happens and not at the end.

```bash
pnpm build          # next build, in apps/web
pnpm bundle-size    # measures .next and compares it with apps/web/bundle-budget.json
```

`pnpm check` runs both. In CI the step is "The JavaScript bundle stays within its budget", right after the build. The command prints a table, and on failure it names each number that is over:

```
Client JavaScript, gzip (budget in bundle-budget.json)
  shared by every page     168.1 kB   budget   185.0 kB
  largest chunk             71.8 kB   budget    80.0 kB
  all client JavaScript    704.5 kB   budget   780.0 kB
  first load of a route, budget 540.0 kB each:
    /[workspace]/views/[viewId]                  489.7 kB
    …
```

### What is measured

All sizes are **gzip level 9 bytes** of the files the browser downloads, read from the finished build in `apps/web/.next` (`scripts/bundle-size.ts`). They do not depend on the machine, only on the code, the dependencies and the Next.js version.

| Number | What it adds up | Why |
| --- | --- | --- |
| `shared` | The polyfill and main chunks in `build-manifest.json`: loaded by every page | A growing runtime hurts every screen |
| `route` | For each route, the shared files plus the chunks of the root layout and of the page (its `page_client-reference-manifest.js`), each file once. The limit is for **every** route, so the largest is the one that counts | The first visit to a screen |
| `total` | Every `.js` file in `.next/static/chunks` | The whole app, including lazy chunks nobody loads at once |
| `chunk` | The largest single file | A big dependency landing in one chunk |

The `/dev/*` pages (design catalogue, test boards) and the error pages are left out: nobody loads them. Source maps are not JavaScript the browser downloads, so they are not counted.

### The budget

`apps/web/bundle-budget.json`, in bytes. Set on 2026-12-13 about 10 % above what the build measured that day, so ordinary work fits and a real jump does not.

| Number | Measured | Budget |
| --- | --- | --- |
| `shared` | 168.1 kB (172,118 B) | 185 kB (189,440 B) |
| `route` | 489.7 kB (501,481 B), `/[workspace]/views/[viewId]` | 540 kB (552,960 B) |
| `total` | 704.5 kB (721,373 B) | 780 kB (798,720 B) |
| `chunk` | 71.8 kB (73,503 B) | 80 kB (81,920 B) |

The routes that sit well under the limit (the sign-in screens load 220 to 261 kB) share it, so a growth on those screens is caught only when it is large. The route limit is one number on purpose; a per-route table can come when a route has a reason for its own limit.

### When it fails

1. Run `pnpm build && pnpm bundle-size` and read which number is over, and by how much.
2. Look for what grew. A new dependency is the usual cause: check what it adds (`pnpm why <name>`, and the chunk named in the output). Prefer a lazy `import()` for code that a screen needs only after an action (a dialog, an editor, a preview), and a smaller library over a bigger one.
3. If the growth is the point of the change and worth its size, **raise the budget in the same pull request**: edit the number in `apps/web/bundle-budget.json`, and write why in the description (what grew, by how many kB, why it is worth it). Update the table above. The budget is not a wall; it makes a decision visible to the reviewer.

Lowering the budget when the app shrinks is welcome and just as easy.

### Known limits

- The numbers come from the Turbopack build (`next build` in Next.js 16). If Next.js changes the manifest files the script reads, `pnpm bundle-size` fails with an error instead of passing; fix the script then (`scripts/bundle-size.test.ts` has a fixture of the format).
- It measures what is downloaded, not what the browser spends running it. Start-up time on a slow phone is a different measurement and has none yet.
