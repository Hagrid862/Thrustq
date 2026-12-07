# 0001. Native apps approach

> Issue: [#11 Choose approach for native apps](https://github.com/Hagrid862/Thrustq/issues/11) · Parent: [#3 Cross-platform strategy](https://github.com/Hagrid862/Thrustq/issues/3) · Related: [#12 Offline and sync](https://github.com/Hagrid862/Thrustq/issues/12), [#13 Platform differences](https://github.com/Hagrid862/Thrustq/issues/13)
>
> **Status:** Accepted · **Date:** 2026-12-06 (proposed and accepted the same day)

## Context

- Thrustq ships as a **desktop web app** first (D6). The web frontend is **Next.js** (decided). The backend (NestJS or ASP.NET Core 10) and the database (leaning PostgreSQL) are not decided yet and are **out of scope here** (see [Inputs for the backend ADR](#inputs-for-the-backend-adr)).
- **iOS and macOS apps come only after a stable web MVP**, months later. When they come, quality has to be high: smooth animations, native gestures, widgets, Spotlight, push.
- It's a **hobby project**: a few hours a week. Every extra codebase is real maintenance. A lot of the code will be written by AI agents, so the stack should be well known to models.
- The owner is mid-to-advanced in TypeScript, NestJS and ASP.NET, and has basic SwiftUI.
- Product constraints ([MVP scope](../../product/mvp-scope.md)): instant optimistic updates, a local copy with a sync queue (D11), keyboard-first, multi-user with strict server-side access control, magic-link sign-in (D16), Resend for email (D25). Words follow the [glossary](../../product/glossary.md).

The real question isn't "which native tech", since native is months away. It's **which choices we make now so native stays possible later without paying for it now.**

## Decision drivers

1. **Native quality later**: iOS and macOS feel, gestures, widgets, Spotlight, push.
2. **Zero native cost now**: nothing native is built before the web MVP is stable.
3. **Few codebases**: one person, a few hours a week.
4. **AI-agent friendliness**: mainstream, well-documented stacks.
5. **Fits local-first sync** (D11): every client needs a local copy, a mutation queue and the same permission model.
6. **Keeps the web stack simple**: Next.js stays a normal web app.

## Options considered

Ratings: ●●● good · ●●○ OK · ●○○ weak.

| Option | Native quality | Sync fit | Solo effort | AI-friendly | Web stack impact |
| --- | --- | --- | --- | --- | --- |
| **A1. Web now, later one multiplatform SwiftUI app (iOS + macOS)** | ●●● | ●●○ needs a Swift sync client | ●●○ one extra codebase, later | ●●○ | Clean API and sync protocol from day one |
| A2. Web now, later two SwiftUI apps | ●●● | ●●○ | ●○○ two extra codebases | ●●○ | Same as A1 |
| B1. React Native (+ react-native-macos) | ●●○ iOS good, macOS lags | ●●● reuses the TS sync client | ●●○ | ●●● | Shared TS packages, but a second UI tree |
| B2. Tauri 2 (desktop + mobile) | ●○○ web UI in a webview | ●●● reuses web code | ●●○ | ●○○ Rust + mobile plugins | Small: web app reused |
| B3. Capacitor wrapper | ●○○ web UI in a webview | ●●● | ●●● | ●●● | Small: needs a static-exportable client |
| B4. Electron (macOS only) | ●●○ on Mac, nothing on iOS | ●●● | ●●○ | ●●● | Small |
| C. PWA only, or PWA first then decide | ●○○ no widgets or Spotlight | ●●● | ●●● | ●●● | Manifest and service worker only |
| D. Hybrid: native shell + WKWebView screens | ●○○ two worlds in one app | ●○○ two local stores | ●○○ | ●●○ | Web screens must be embeddable |

### A. Web first, then native SwiftUI

- **Native quality:** the best possible: SwiftUI, WidgetKit, Core Spotlight, App Intents, APNs, native gestures and animations. This is what Linear did for mobile: its iOS app is native Swift, mostly SwiftUI ([Linear Mobile](https://linear.app/changelog/2024-09-19-introducing-linear-mobile), [Product Hunt comments by the team](https://producthunt.com/p/linear/linear-mobile-2)).
- **One app or two:** a single multiplatform SwiftUI target covers iOS and macOS with shared models, sync and most views. Platform-specific bits (menus, keyboard shortcuts, windows on Mac, gestures on iOS) live in `#if os(...)` branches or small separate views. **A1 is clearly better than A2** for a solo maintainer.
- **Sync:** needs a Swift implementation of the sync client (SQLite, a mutation queue, applying server changes). Small if the protocol is simple and documented. A sync engine with both JS and Swift SDKs also works: e.g. PowerSync has a stable Swift SDK ([docs](https://docs.powersync.com/client-sdks/reference/swift)).
- **Effort:** zero now. Later, a second codebase in a language the owner knows only at a basic level. AI agents handle SwiftUI reasonably well, but Apple's APIs change every year, so expect more review than for TypeScript.
- **Distribution:** App Store for iOS. App Store or notarized direct download for macOS. Needs a paid Apple Developer Program membership.
- **Risks:** the Swift sync client drifts from the TS one. Mitigation: one written protocol spec and shared test fixtures (JSON cases both clients must pass).

### B. Shared code

- **B1. React Native.** The UI is native components on iOS, and the TS sync client and types can be shared. But macOS goes through Microsoft's separate `react-native-macos` fork, which follows core React Native with a delay (core is at 0.86–0.89 in 2026 ([releases](https://reactnative.dev/docs/releases)); I could not confirm the current macOS fork version). Widgets, Spotlight and share extensions still need Swift. Mac quality at Linear level is hard.
- **B2. Tauri 2.** It reuses the web UI in the system webview on desktop and mobile. Push on iOS relies on community plugins ([example](https://github.com/yanqianglu/tauri-plugin-mobile-push)), and I found nothing about WidgetKit. Adds Rust. A webview UI won't meet the native-quality bar on iOS.
- **B3. Capacitor.** Mature (Capacitor 8 since Dec 2025, 8.5 in July 2026 ([announcement](https://ionic.io/blog/announcing-capacitor-8), [8.5](https://ionic.io/blog/capacitor-8-5-released))), but it's still the web UI in a webview. Fine for "an app in the store", not for native gestures and feel.
- **B4. Electron.** Worth noting: **Linear's own Mac app is Electron** ([Desktop Insights](https://desktopinsights.com/apps/linear)), so a polished web app in a shell can feel "Linear-level" on the Mac. But it doesn't do iOS, doesn't do widgets or Spotlight without native extensions, and ships a ~300 MB app.

### C. PWA

- Next.js supports a manifest and web push out of the box. iOS supports web push **only for web apps added to the Home Screen**, iOS 16.4+ ([Next.js PWA guide](https://nextjs.org/docs/app/guides/progressive-web-apps), [Apple docs](https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers)). No widgets, no Spotlight, no native gestures.
- One source claims Home Screen web apps don't work in the EU since iOS 17.4. As far as I remember Apple reversed that before release, but I couldn't confirm it in this research, so check before relying on PWA push in the EU.
- **Good as a cheap bonus** (installable web app, later web push), **not as the native strategy.**

### D. Hybrid (native shell + WKWebView for some screens)

- Two UI technologies, two navigation models, two local stores to keep in sync, and auth shared between the webview and native code. It costs more than either pure option and feels inconsistent. Only reasonable for rarely used screens (e.g. settings), and even then not needed.

## Decision

**Accepted: Option A1. Build the web app now. Later, after the web MVP is stable, build one multiplatform SwiftUI app for iOS and macOS.** Pay nothing native now, but make the day-one choices below so the Swift app is "just another client".

Why:
- Meets the native-quality bar where it matters most (iOS, widgets, Spotlight, push). Shared-code options miss it on at least one platform.
- One extra codebase, and only when the web is stable. Shared-code options would add native tooling to the web MVP now, or replace the Next.js UI.
- The main advantage of shared code is reusing the TS sync client. A small, documented sync protocol gives most of that advantage without tying the native app to a webview or JS runtime.

### Day-one rules (binding now)

| # | Choice | Why native needs it |
| --- | --- | --- |
| 1 | **The backend is a separate API service, and the only place for business logic and permission checks.** Next.js is a UI client only: it renders UI and may proxy requests, but has no data rules of its own (no business logic or permission checks in Server Actions). | A Swift app can't call Next.js Server Actions. Permission rules must exist once. |
| 2 | **One written API contract (OpenAPI) as the source of truth**, generated from the backend. TS types for the web are generated from it, and later Swift types ([swift-openapi-generator](https://github.com/apple/swift-openapi-generator)). REST + sync endpoints; no GraphQL. | Every client gets the same types without hand-written duplicates. |
| 3 | **A client-agnostic sync protocol** (#12): pull changes since a cursor, push a queue of mutations with client-generated mutation IDs, server is authoritative and checks permissions on every mutation. Documented, with shared JSON test fixtures. #12 chooses between **our own small protocol** or **a sync engine with both JS and Swift SDKs** (e.g. PowerSync). A Swift client must be possible either way. **JS-only sync engines are ruled out.** | The Swift app reimplements or reuses the same protocol. A JS-only engine (e.g. Zero is TypeScript-first, [docs](https://zero.rocicorp.dev/docs/sync)) would force a webview or a rewrite. |
| 4 | **Client-generated IDs** (UUID v7) for issues, comments and mutations. The issue number (`WEB-42`) is assigned by the server. | Offline create on any client (D11, `WEB-?`). |
| 5 | **One session model with two transports**: an HTTP-only cookie for the web, a bearer access token + refresh token for other clients. Magic-link sign-in (D16) can finish in a browser **or** an app (link can later become a universal link). Implement only the cookie path now; design the token path. | Native apps don't use the web's cookies. Retrofitting tokens into a cookie-only auth is painful. |
| 6 | **Notifications as server-side data**: assignment events and the "new" marker state (`assignment_seen_at`) live in the database, not in the web client. Delivery is a separate step. | APNs push and widgets later read the same data; push becomes one more delivery channel. |
| 7 | **Stable, client-neutral URLs**: e.g. `/{workspace}/issue/WEB-42`, with old-ID redirects (D4). | Universal links, Spotlight results and widgets open the same addresses. |
| 8 | **Neutral data formats**: Markdown as stored text, UTC ISO 8601 timestamps, enums as the glossary's code names. | Swift renders and parses them without web-only assumptions. |

### Defer (decide when native starts)

- SwiftUI app structure, minimum iOS / macOS versions, local store (SQLite with GRDB, SwiftData, or a sync engine's SDK).
- Which native extras ship first (widgets, Spotlight, share extension, push).
- Push setup (APNs directly or through a provider), and web push for the PWA.
- macOS distribution: decided later, in [platform differences](../../product/platform-differences.md) (D-N4): Mac App Store.
- Android: maybe someday. Nothing Android-specific now; the API and sync stay client-neutral (choices 1–3, 5) so the door stays open.
- Platform differences in detail (#13).

## Consequences

**Good**
- The web MVP stays a plain Next.js app: no native tooling, no extra build targets.
- Any client (Swift, CLI, later public API) talks to the same API and sync protocol.
- Permissions live in one place (the backend), which the MVP requires anyway (success criterion 2).
- AI agents work in mainstream TS (and later SwiftUI), with generated types on both sides.

**Bad**
- Two sync client implementations later (TS and Swift). Mitigated by a small protocol and shared fixtures.
- No Server Actions for data, a little more boilerplate in Next.js.
- The token auth design has to be done now, even though it's only used later.
- When native starts, the owner has to grow from basic to solid SwiftUI, with AI help.

**Revisit if**
- **Android becomes a goal.** This is the explicit trigger to reconsider React Native (one codebase for iOS, Android and maybe macOS) before starting the SwiftUI app.
- The SwiftUI app is far off and the Mac needs a desktop app sooner: reconsider a thin Electron or Tauri wrapper of the web app (not planned; the decision is to wait).
- Native gets cancelled: a PWA plus an Electron or Tauri Mac shell is enough, and choice 5's token path can be dropped.

## What this means for the web stack

- **Next.js** is a UI client: App Router, React, client-side local store and sync client. SSR only where it helps (first load, sign-in pages). It doesn't connect to the database.
- **Data access** goes through generated TS types from the OpenAPI contract, plus the sync client from #12.
- **Auth**: magic link (D16, emails via Resend, D25) → HTTP-only session cookie for the web. The backend owns sessions and can issue tokens later.
- **Real-time**: none needed for the MVP (refresh on focus or polling, D11). The sync pull endpoint is what native will use too.
- **PWA**: optional and cheap (manifest; later web push). Not part of the native strategy.
- **Repository**: a monorepo with `apps/web`, the backend, and a `packages/` folder for generated API types and the TS sync client. The Swift app joins later as `apps/apple`.

## Inputs for the backend ADR

[ADR 0003](0003-backend-and-database.md) decides the backend framework and database (renumbered: ADR 0002 is the offline and sync model). This ADR only states what native and sync need from it.

**Requirements**

1. Generates an OpenAPI contract from code, reliably.
2. Cookie **and** bearer token auth on the same session model. Magic links, rate limits on sign-in.
3. Transactional mutation processing: apply a batch of client mutations in order, idempotent by mutation ID, with permission checks per mutation.
4. A change feed for sync: changes since a cursor, filtered by what the user can see, including "you lost access" events (D9, removed member's local copy).
5. Background jobs: email via Resend, later APNs push.
6. Works with PostgreSQL well (migrations, transactions, maybe logical replication if #12 picks a sync engine that uses it).
7. Cheap to host (D6) and well known to AI agents.

**NestJS vs ASP.NET Core 10 on these**

| Requirement | NestJS | ASP.NET Core 10 |
| --- | --- | --- |
| OpenAPI | `@nestjs/swagger`, decorator-based, needs discipline to stay accurate | Built-in OpenAPI generation, typed end to end |
| Shared types with Next.js | Same language: can share schemas (e.g. zod) directly, plus OpenAPI | Only through OpenAPI codegen |
| Cookie + token auth | Passport or custom guards, flexible | Built-in authentication handlers for cookies and bearer tokens |
| Transactions, mutation batches | Depends on the ORM (Prisma, Drizzle, TypeORM) | EF Core, mature transactions |
| Background jobs | BullMQ (needs Redis) or Postgres-based queues | Hosted services, Hangfire / Quartz, Postgres-backed |
| Resend | Official Node SDK | HTTP API (check for a maintained .NET SDK) |
| Sync engine compatibility | Most JS sync tooling is TS-first | Engines with a separate sync service (e.g. PowerSync) work with any backend |
| Long-term support | Follows Node LTS | .NET 10 is LTS until Nov 14, 2028 ([policy](https://dotnet.microsoft.com/platform/support/policy/dotnet-core)) |
| One language across web and backend | Yes (TS) | No (TS + C#) |

Neither is blocked by native. The biggest tilt: NestJS shares a language and types with Next.js (fewer languages for a solo developer and AI agents). ASP.NET has stronger built-in auth, OpenAPI and long-term support.

## What I verified

Checked with web searches on 2026-12-06. Fast-moving, re-check when native starts.

| Claim | Source |
| --- | --- |
| Linear Mobile is native (Swift and Kotlin), iOS UI mostly SwiftUI | [Linear changelog](https://linear.app/changelog/2024-09-19-introducing-linear-mobile), [Product Hunt](https://producthunt.com/p/linear/linear-mobile-2) |
| Linear's Mac app is Electron (third-party tracker, not Linear's own docs) | [Desktop Insights](https://desktopinsights.com/apps/linear) |
| iOS web push only for Home Screen web apps, iOS 16.4+; Next.js documents manifest and web push | [Apple](https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers), [Next.js](https://nextjs.org/docs/app/guides/progressive-web-apps) |
| PowerSync Swift SDK is stable, native Swift since v1.14, Postgres supported | [PowerSync Swift docs](https://docs.powersync.com/client-sdks/reference/swift) |
| Zero (Rocicorp) is TypeScript-first; no official Swift client found | [Zero docs](https://zero.rocicorp.dev/docs/sync) |
| Capacitor 8 released Dec 2025, 8.5 July 2026 | [Ionic](https://ionic.io/blog/announcing-capacitor-8), [Ionic](https://ionic.io/blog/capacitor-8-5-released) |
| React Native core at 0.86+ in 2026; current `react-native-macos` version **not confirmed** | [React Native releases](https://reactnative.dev/docs/releases) |
| Tauri 2 iOS push via community plugins; **WidgetKit support not found** | [tauri-plugin-mobile-push](https://github.com/yanqianglu/tauri-plugin-mobile-push), [Tauri docs](https://v2.tauri.app/start/) |
| .NET 10 is LTS, released Nov 11, 2025, supported until Nov 14, 2028 | [.NET support policy](https://dotnet.microsoft.com/platform/support/policy/dotnet-core) |
| EU status of Home Screen web apps | **Resolved later** (see the list below): kept in the EU |

## Owner decisions

Accepted on 2026-12-06.

| # | Topic | Decision |
| --- | --- | --- |
| 1 | Native approach | One multiplatform SwiftUI app for iOS and macOS, after the web MVP is stable (A1). |
| 2 | Mac before the SwiftUI app | Wait for the SwiftUI app. No Electron or Tauri wrapper. Revisit only if the SwiftUI app is far off. |
| 3 | Sync constraint for #12 | Own small protocol, or an engine with JS and Swift SDKs (e.g. PowerSync). A Swift client must be possible. JS-only engines are ruled out. Final choice in #12. |
| 4 | Next.js role | UI client only. Business logic and permission checks live in the separate backend service. No data rules in Server Actions. |
| 5 | Android | Maybe someday. Keep the API and sync neutral, defer the decision. If Android becomes a goal, reconsider React Native. |

## To verify before native work starts

Open on 2026-12-06; followed up in [platform differences](../../product/platform-differences.md#what-i-verified) (#13):

1. ~~The current `react-native-macos` version and its lag behind core React Native.~~ **Moot** given the SwiftUI decision. For the record: npm listings show the 0.81 line while core is at 0.86+. Relevant again only if Android brings React Native back.
2. ~~Whether Tauri 2 supports iOS widgets (WidgetKit).~~ **Moot** given the SwiftUI decision; still unverified. Relevant only if a wrapper is reconsidered.
3. ~~Whether Home Screen web apps work in the EU.~~ **Resolved:** Apple kept WebKit-based Home Screen web apps in the EU before iOS 17.4 shipped ([MacRumors](https://www.macrumors.com/2024/03/01/apple-walks-back-decision-to-disable-eu-web-apps/)). Web push is part of that capability, but no separate EU confirmation was found.
