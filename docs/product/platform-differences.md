# Platform differences

> Issue: [#13 Document platform differences](https://github.com/Hagrid862/Thrustq/issues/13) · Parent: [#3 Cross-platform strategy](https://github.com/Hagrid862/Thrustq/issues/3)
>
> **Builds on:** [MVP scope](mvp-scope.md) (D1–D25), [user flows](user-flows.md), [glossary](glossary.md), [ADR 0001](../architecture/decisions/0001-native-apps-approach.md) (one SwiftUI app for iOS and macOS, after the web MVP), [ADR 0002](../architecture/decisions/0002-offline-and-sync-model.md) (offline and sync).
>
> **Status:** agreed. Owner decisions are under [Decisions made](#decisions-made).

## Platforms

| # | Platform | When | Goal |
| --- | --- | --- | --- |
| 1 | **Web, desktop** | MVP | The product. Keyboard-first, everything in the MVP scope. |
| 2 | **Web, phone** | MVP | Readable (scope: Should). No polished mobile UI. |
| 3 | **macOS app** (SwiftUI) | Later | Native Mac app: menus, windows, shortcuts, Spotlight, widgets. Same codebase as iOS. |
| 4 | **iOS app** (SwiftUI, iPhone and iPad) | Later | Native touch app: gestures, push, widgets. Same codebase as macOS. |

**Columns in the tables:** **MVP** ships with the web MVP. **Later** comes with or after the native app. **Never** is a deliberate no.

## Keyboard and shortcuts

Display rule (glossary): keys are shown as keycaps, `⌘` on Apple platforms, `Ctrl` on Windows and Linux. Letters are uppercase. Single-letter shortcuts only work when focus isn't in a text field.

| Action (README) | Web desktop | Web phone | macOS app | iOS app | When |
| --- | --- | --- | --- | --- | --- |
| Command menu `⌘K` | `⌘K` / `Ctrl K` | Search button opens it as a sheet | `⌘K`, also in the menu bar | Search tab or button: one field for issues **and** actions | MVP web, later native |
| Create issue `C` | `C` | "+" button | `C`, plus `⌘N` in File menu | "+" button; later widget, Control Center control and Siri shortcut | MVP web, later native |
| Set status, priority, assignee, labels `S P A L` | Keys | Tap the field | Same keys | Swipe actions, long-press menu, tap the field in the issue view | MVP web, later native |
| Assign to me `I` | `I` | Tap the field | `I` | Swipe action "Assign to me" | MVP web, later native |
| Search `/` | `/` | Search button | `/` and `⌘F` | Search tab | MVP web, later native |
| Move `J` / `K`, open `Enter`, back `Esc` | Keys | Scroll, tap, browser back | Keys, plus arrows in lists | Scroll, tap, swipe back | MVP web, later native |
| Arrows on the board | Arrow keys | — (no board on phone web, see below) | Arrow keys | Swipe between columns | MVP web, later native |
| Submit `⌘Enter` | `⌘Enter` / `Ctrl Enter` | "Create" / "Comment" button | `⌘Enter` | "Create" / "Send" button, Return key on a hardware keyboard | MVP web, later native |
| Switch project in quick create `Tab` | `Tab` | Tap the project chip | `Tab` | Tap the project chip | MVP web, later native |
| Hardware keyboard on iPad and iPhone | — | — | — | Same shortcuts as the Mac. iPad lists them when you hold `⌘`. | Later |
| Toggle sidebar `⌘\` | `⌘\` / `Ctrl \` | Menu button opens the drawer | `⌘\`, also in the View menu | iPhone: — (tab bar, no sidebar). iPad with a hardware keyboard: `⌘\` | MVP web, later native |
| Shortcut customization | — | — | — | — | Never in MVP (scope: Later) |

## Navigation

| Topic | Web desktop | Web phone | macOS app | iOS app | When |
| --- | --- | --- | --- | --- | --- |
| Main structure | Sidebar: My issues, teams, projects | Sidebar collapses into a menu button (drawer) | Sidebar (split view), like the web | iPhone: tab bar: My issues, Projects, Search, Settings (D-N1). iPad: sidebar, like the Mac (D-N5). | MVP web, later native |
| My issues as the start page | Yes | Yes | Yes | Yes, first tab | MVP |
| Issue view | Full page, list keeps selection | Full page | Detail pane next to the list, or its own window | Pushed screen (iPhone), detail pane (iPad) | MVP web, later native |
| Settings (members, teams, projects) | Pages | Readable, not optimized | Settings window (`⌘,`) | A settings screen | MVP web, later native |
| Command menu on touch | — | Sheet with search | — | Search field that also lists actions | Later |

## Gestures and touch

| Gesture | Web desktop | Web phone | macOS app | iOS app | When |
| --- | --- | --- | --- | --- | --- |
| Swipe on an issue row (status, assign to me) | — | — | Trackpad swipe actions on rows | Yes | Later |
| Long-press / right-click context menu | Right-click menu, also `Shift+F10` (#694) | Long press (#694) | Right-click menu | Long press | Web now (#694), native later |
| Pull to refresh | — | Browser default | — | Yes (also syncs, ADR 0002) | Later |
| Bottom sheets for pickers | — | Pickers as simple full-width popovers | Popovers | Sheets with detents | Later |
| Drag and drop on the board | Mouse drag (F8) | — | Drag | Long-press and drag | MVP web, later native |
| Drag an issue to another app (link) | — | — | Yes | Yes (iPad) | Later |

## Quick create and inline editing

| Topic | Web desktop | Web phone | macOS app | iOS app | When |
| --- | --- | --- | --- | --- | --- |
| Quick create (F7) | `C`, title, `Enter`, under 3 s | "+" opens the same form | `C` or `⌘N`, same form | "+", title, Return | MVP web, later native |
| Quick create from outside the app | — | — | Menu bar item (optional), Shortcuts | Widget, Control Center control, Shortcuts and Siri, share sheet | Later |
| Inline editing (F8) | Keys or click on the cell | Light edits: status and comments (D-N3). Other fields work but aren't optimized. | Keys or click | Swipe actions, long press, tap in the issue view | MVP web, later native |
| Board | Full board | **List only** (board needs width). Not for a narrow window with a mouse, such as a laptop at 200 % zoom: it keeps the board, so zoom never takes a feature away (WCAG 1.4.4, 1.4.10). | Full board | iPhone: one column at a time, swipe between. iPad: full board. | MVP web, later native |

## Notifications

| Topic | Web desktop | Web phone | macOS app | iOS app | When |
| --- | --- | --- | --- | --- | --- |
| "New" marker: dot in My issues, count in the sidebar (D7, D24) | Yes | Yes | Yes | Yes, plus the tab badge | MVP |
| App icon badge with the new-assignment count | — | — | Dock badge | Home Screen badge | Later |
| Push notification on assignment | — | — | Yes (APNs) | Yes (APNs) | Later |
| Web push | — | Only for web apps added to the Home Screen (iOS 16.4+) | — | — | Optional, when the server has VAPID keys (#704) |
| Email notifications | Yes | Yes | — | — | Post-MVP (P11): a digest, per type. The MVP had none (D7, D25) |
| Widgets (My issues, counts) | — | — | Desktop widget | Home and Lock Screen widgets | Later |

## System integrations

All of these reuse the server data and stable URLs from ADR 0001 (rules 6, 7).

| Integration | macOS app | iOS app | Notes | When |
| --- | --- | --- | --- | --- |
| Deep links / universal links | Yes | Yes | `/{workspace}/issue/WEB-42` opens the app if installed, the web otherwise. Old IDs redirect (D4). Links to things you can't see open "Not found". | Later (URLs fixed in MVP) |
| Spotlight | Index visible issues | Index visible issues | Only issues in the local copy. Removed on purge and sign-out (ADR 0002). | Later |
| Widgets | Yes | Yes | Read-only. Tapping opens the issue. | Later |
| Share extension | Yes | Yes | "Create issue from…" (link or text from another app). | Later |
| App Intents / Shortcuts / Siri | Yes | Yes | Create issue, open My issues, set status. | Later |
| Menu bar | Full menu bar with all commands | — | Every command shows its shortcut. | Later |
| Menu bar extra (status item) | Optional | — | Quick create and new-assignment count. | Later, optional |
| Handoff | Yes | Yes | Continue viewing an issue on the other device, using the issue URL. Cheap once deep links exist. | Later |

## Authentication

| Topic | Web | macOS app | iOS app | When |
| --- | --- | --- | --- | --- |
| Sign-in method | Email magic link (D16) | Same | Same | MVP web |
| Sign-in email | Magic link **and** sign-in code in one email (D16, D-N2) | Same | Same | MVP |
| Opening the magic link | Opens in the browser | Universal link opens the app | Universal link opens the app | Link MVP, universal link later |
| Link opened on another device (e.g. email read on the Mac, app on the iPhone) | Type the sign-in code instead | Type the sign-in code | Type the sign-in code | MVP web, later native |
| Session transport (ADR 0001 rule 5) | HTTP-only cookie | Bearer + refresh token in the Keychain | Bearer + refresh token in the Keychain | Cookie MVP, tokens later |
| Sign in with Apple | — | Not required: we offer no third-party login, only email | Same | Never (unless social login is added) |
| Sign-out | Deletes the local copy (ADR 0002) | Same, plus Spotlight index and widget data | Same | MVP web, later native |

## Offline and sync

Same model on every platform (ADR 0002): a full local copy of what you can see, a persisted mutation queue, pull every 30 s while visible, on focus and after each send.

| Topic | Web desktop / phone | macOS app | iOS app | When |
| --- | --- | --- | --- | --- |
| Local store | IndexedDB (Dexie) | SQLite | SQLite | MVP web, later native |
| Several tabs or windows | Tabs share one store; one tab syncs for all (e.g. Web Locks) | One app process, one sync client for all windows | One sync client | MVP |
| "Visible" for polling | Tab visible | App active (any window) | App in the foreground | MVP web, later native |
| Background sync | None | While running, even in the background | **Best effort only.** iOS decides when background refresh runs, and may not run it for rarely used apps. Sync on launch and foreground; later silent push can trigger a pull. | Later |
| Sync indicator (F17) | Calm indicator in the shell, only when offline or syncing; nothing when synced | Same, in the window | Same, under the navigation bar | MVP web, later native |

## Windows (macOS)

| Topic | Decision | When |
| --- | --- | --- |
| Main window | Sidebar, list or board, detail pane. | Later |
| Open an issue in its own window | Yes: double-click, or "Open in new window" in the context menu. | Later |
| Several main windows | Yes, each with its own project or view. All share one local store. | Later |
| Settings window | `⌘,`. Same sections as the web settings. | Later |
| Tabs (native window tabs) | Free with SwiftUI document-less windows; not a goal. | Later, optional |

## Accessibility

| Topic | Web | macOS / iOS apps | When |
| --- | --- | --- | --- |
| Screen readers | Semantic HTML, ARIA for list, board and pickers. Rows read "WEB-42, title, In Progress, High". The "new" dot reads "New assignment". | VoiceOver with the same labels | MVP web, later native |
| Keyboard | Every Must action without a mouse (success criterion 5), visible focus | Full keyboard access on Mac and iPad | MVP |
| Text size | Respects browser zoom up to 200% | Dynamic Type (iOS), system text size (Mac) | MVP web, later native |
| Reduce motion | `prefers-reduced-motion` | Reduce Motion setting | MVP web, later native |
| Contrast | Contrast-checked tokens (#14) | Increase Contrast setting | MVP web, later native |

## Theming

| Topic | All platforms | When |
| --- | --- | --- |
| Light and dark | Follow the system (scope: Must). The same design tokens (#14) on web and native. | MVP web, later native |
| Manual theme override | Not in the MVP (fewer decisions). | Later, optional |
| Platform look | Native apps use native controls (menus, sheets, materials) with Thrustq's colors. They don't copy the web pixel for pixel. | Later |

## Distribution

| Topic | Web | macOS app | iOS app | When |
| --- | --- | --- | --- | --- |
| Delivery | Deployed to the host (D6) | Mac App Store (D-N4) | App Store | MVP web, later native |
| Beta testing | Preview deploys | TestFlight | TestFlight | Later |
| Requirements | — | Apple Developer Program, App Review, App Sandbox | Apple Developer Program, App Review | Later |
| Updates | Instant | Mac App Store | Store; old versions keep working for one protocol version (ADR 0002) | Later |
| Price | Free during private launch | Free, no in-app purchases | Free, no in-app purchases | Later |

## Per-flow differences

How each flow from the [user flows](user-flows.md) changes on the native apps. Web phone: readable versions of F9–F11, plus light edits (status in F8, comments in F13, D-N3). The rest works but isn't optimized.

| Flow | macOS app | iOS app |
| --- | --- | --- |
| F1 Sign in and first run | Magic link opens the app (universal link), or type the sign-in code. First-run screens in a window. | Same. Workspace creation possible, but likely done on the web first. |
| F2 Invite people | Same as web: bottom of the sidebar, or `⌘K`. | iPad: bottom of the sidebar, plus the system share sheet for links. iPhone: no entry (no sidebar). |
| F3 Accept an invitation | Invitation link opens the app if installed. | Same. |
| F4 Create a team | Settings window. | Settings screen. Owner-only, rare on a phone. |
| F5 Create a project | Settings window or `⌘K`. | Settings screen. |
| F6 Create issue (full form) | Sheet in the window, `⌘Enter`. | Full-screen sheet, "Create" button. |
| F7 Quick create | `C` or `⌘N`; also menu bar extra and Shortcuts. | "+" button; also widget, Control Center control, Shortcuts, share extension. |
| F8 Inline editing | Same keys as the web, right-click menu, trackpad swipes. | Swipe actions, long press, pickers as sheets. |
| F9 Browse list and board | Split view, board with drag. | Tab bar on iPhone; list by default, board as swipeable columns. iPad: sidebar and full board. |
| F10 My issues | Sidebar item, Dock badge. | First tab, tab badge, Home Screen badge. |
| F11 Search and filter | `⌘K`, `/`, `⌘F`; filter bar. | Search tab; filters as a sheet. |
| F12 Command menu | `⌘K`, and the full menu bar. | Search field that also lists actions. |
| F13 Comment | Same, `⌘Enter`. | Comment field above the keyboard, "Send". |
| F14 Move issue | `⌘K` → Move to project. Needs a connection. | Long-press menu → Move to project. Needs a connection. |
| F15 Remove a member | Settings window. | Settings screen. |
| F16 See a new assignment | Dot, sidebar count, Dock badge; push later. | Dot, tab badge, Home Screen badge; push later. |
| F17 Connection drop | Same model. Sync continues while the app runs. | Same model. No reliable background sync; syncs on foreground. |

## Decisions made

### Following from earlier decisions

1. **Shortcut display:** `⌘` on Apple platforms, `Ctrl` elsewhere (glossary). The Mac app uses the same single-letter shortcuts as the web, plus standard Mac ones (`⌘N`, `⌘F`, `⌘,`, `⌘W`) in the menu bar.
2. **One codebase, two platforms:** iPad uses the Mac-like layout (sidebar, full board, keyboard). iPhone uses a compact layout (ADR 0001).
3. **No push, badges or widgets in the MVP.** The "new" marker is the only notification (D7, D24). Web push came after the MVP, as an option ([#704](https://github.com/Hagrid862/Thrustq/issues/704)).
4. **Stable URLs** are the base for universal links, Spotlight, widgets, Handoff and share links (ADR 0001 rule 7).
5. **Native tokens in the Keychain**, web cookie in the browser (ADR 0001 rule 5). Sign in with Apple isn't required because only email sign-in exists.
6. **Same sync model everywhere** (ADR 0002). iOS can't rely on background refresh, so it syncs on launch and foreground.
7. **Sign-out also clears the Spotlight index and widget data** (follows from ADR 0002's sign-out rule).
8. **System light and dark theme on every platform**, one set of design tokens (#14).
9. **Phone web shows the list, not the board** (D6).

### Owner decisions

Decided on 2026-12-06.

| # | Topic | Decision |
| --- | --- | --- |
| D-N1 | iPhone navigation | Tab bar: My issues, Projects, Search, Settings. iPad and Mac keep the sidebar. |
| D-N2 | Magic link on another device | The sign-in email contains **both** the magic link and a short sign-in code to type in. Applies to the web too, so it's part of the MVP email template (D16 in the scope). |
| D-N3 | Phone web in the MVP | Readable, plus light edits: status and comments. No phone-specific design. |
| D-N4 | Mac distribution | Mac App Store. Setup waits until native work starts. |
| D-N5 | iPad | In the first native release, with the sidebar layout. |

## What I verified

Web searches on 2026-12-06.

| Claim | Result | Source |
| --- | --- | --- |
| Home Screen web apps in the EU (ADR 0001, to-verify item 3) | **Resolved:** Apple dropped the plan before iOS 17.4 shipped and kept WebKit-based Home Screen web apps in the EU. Web push is part of that existing capability; I didn't find a separate EU-specific confirmation for push. | [MacRumors](https://www.macrumors.com/2024/03/01/apple-walks-back-decision-to-disable-eu-web-apps/), [TechCrunch](https://techcrunch.com/2024/03/01/apple-reverses-decision-about-blocking-web-apps-on-iphones-in-the-eu/) |
| iOS web push needs a Home Screen web app, iOS 16.4+ | Confirmed | [Apple](https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers) |
| `react-native-macos` lag (ADR 0001, to-verify item 1) | **Moot** given SwiftUI; for the record: npm listings show the 0.81 line (0.81.9) while core React Native is at 0.86+, so the macOS fork lags by several minor versions. The listing was a cached page, so check npm directly if it matters. | [unpkg](https://unpkg.com/browse/react-native-macos@0.78.3), [React Native releases](https://reactnative.dev/docs/releases) |
| Tauri 2 and iOS widgets (ADR 0001, to-verify item 2) | **Moot:** SwiftUI was chosen (ADR 0001), so widgets come from WidgetKit directly. Still unverified, relevant only if a wrapper is reconsidered. | — |
| iOS background refresh is decided by the system, best effort, rarely-used apps may get none | Confirmed (Apple docs and DTS answers) | [BGAppRefreshTask](https://developer.apple.com/documentation/backgroundtasks/bgapprefreshtask), [Apple forums](https://developer.apple.com/forums/thread/725675) |
| iPad shows app shortcuts when you hold `⌘` | Confirmed; toolbar buttons may need a title to show up | [WWDC20](https://developer.apple.com/videos/play/wwdc2020/10109/), [Apple forums](https://developer.apple.com/forums/thread/734256) |
| Sign in with Apple not required for email-only sign-in | **From memory** (App Review guideline 4.8 covers third-party and social login). Re-check before submission. | — |
