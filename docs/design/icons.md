# Icons

> Related: [#14 Design tokens](https://github.com/Hagrid862/Thrustq/issues/14), [#16 Components](https://github.com/Hagrid862/Thrustq/issues/16) · Builds on: [platform differences](../product/platform-differences.md), [glossary](../product/glossary.md)
>
> **Status:** decided by the owner on 2026-12-06. Figma: file "Thrustq", page "Design system" (section 05, "Icons" block) and the `icon/*` components on page "Components".

## Decision

1. **Web:** [Tabler Icons](https://tabler.io/icons), outline style, through `@tabler/icons-react`.
2. **macOS and iOS:** [SF Symbols](https://developer.apple.com/sf-symbols/), mapped one-to-one from the table below.
3. **Status and priority icons stay custom** on every platform. They carry meaning (shape = status, bar count = priority) and must look the same on web and native.

## Why

- **Fits the look.** Tabler is a 24 px outline set with round caps and joins. Drawn at 16 px with a 1.5 px stroke, it matches the calm, dense UI.
- **Large and consistent.** One style for every icon we need now and later (the README lists 6,898 icons: 5,525 outline, 1,373 filled).
- **License.** MIT: free for commercial use, no attribution in the UI.
- **Cheap on the web.** ES-module React components, tree-shaken. Next.js optimizes `@tabler/icons-react` imports by default.
- **Native feels native.** SF Symbols follow Dynamic Type, weight and accessibility settings. They cannot ship on the web (Apple's license), so the web needs its own set anyway.

Considered: Lucide (very similar, also MIT; Tabler has more icons and an official Figma plugin) and Phosphor (more styles than we need). Using SF Symbols everywhere is not allowed.

## Verified facts (2026-12-06)

| Fact | Value | Source |
| --- | --- | --- |
| Current version | `@tabler/icons` and `@tabler/icons-react` **3.55.0**, published 2026-12-01 | npm registry (`registry.npmjs.org/@tabler/icons/latest`) |
| License | **MIT** (package metadata and repository) | [github.com/tabler/tabler-icons](https://github.com/tabler/tabler-icons) |
| Icon count | 6,898 (5,525 outline, 1,373 filled), per the README | same |
| Defaults | 24 × 24 grid, `stroke-width` 2, `stroke="currentColor"`, round caps and joins, `fill="none"` | SVG source, e.g. [search.svg](https://cdn.jsdelivr.net/npm/@tabler/icons@3.55.0/icons/outline/search.svg) |
| React props | `size` (default 24), `color` (default `currentColor`), `stroke` (default 2), plus SVG attributes | [docs.tabler.io/icons/libraries/react](https://docs.tabler.io/icons/libraries/react) |
| Packages | `@tabler/icons` (raw SVG), `@tabler/icons-react`, `-sprite`, `-webfont`, `-react-native`, `-vue`, `-svelte`, `-solidjs`, `-angular`, and others | README |
| SVG source | `https://cdn.jsdelivr.net/npm/@tabler/icons@<version>/icons/outline/<name>.svg`; sprite at `@tabler/icons-sprite/dist/tabler-sprite.svg` | README, jsDelivr |
| Figma | Official plugin (search, insert, change size and stroke) | [docs.tabler.io/icons/plugins/figma](https://docs.tabler.io/icons/plugins/figma/), source [tabler/tabler-icons-figma](https://github.com/tabler/tabler-icons-figma) |
| Next.js | `@tabler/icons-react` is on the default `optimizePackageImports` list | [nextjs.org docs](https://nextjs.org/docs/app/api-reference/config/next-config-js/optimizePackageImports) |
| SF Symbols | "over 7,000 symbols", current release SF Symbols 27 | [developer.apple.com/sf-symbols](https://developer.apple.com/sf-symbols/) |
| SF Symbols license | Symbols are "system-provided images" under the Xcode and Apple SDKs agreement: use them only in apps for Apple platforms, never on the web | Apple developer forums ([1](https://developer.apple.com/forums/thread/739523), [2](https://developer.apple.com/forums/thread/706089)), [Xcode SLA](https://apple.com.cn/legal/sla/docs/xcode.pdf) |

**Not verified:**
- The SF Symbols page itself has no license text. The license ships with the SF Symbols app and the Xcode agreement, so the restriction above comes from those, not from the page.
- I could not find a Figma Community link for the Tabler plugin on Tabler's docs page.
- The SF Symbol names below are from Apple's catalogue as I know it. Check each one in the SF Symbols app before native work starts.

## Usage rules

| Rule | Value |
| --- | --- |
| Default size | **16 px** (rows, sidebar, buttons, menus) |
| Chips, inline status | **14 px** |
| Large buttons, empty states | **20 px** |
| The check in a chip that is on (display properties) | **12 px** |
| iPhone tab bar | **24 px** |
| Visual stroke | **1.5 px at every size** |
| Color | `currentColor`. The parent sets the color from a text token: `text/secondary` by default, `text/primary` on selected items, `accent/text` for the active project, `accent/on-button` on the primary button |
| Caps and joins | Round (Tabler default) |
| Fill | Outline only. No filled Tabler icons. The only filled shapes are the custom status and priority icons. |
| Label | Icon-only buttons get an accessible name and a tooltip ("Create issue `C`"). Decorative icons get `aria-hidden`. |

**Stroke and size.** Tabler's `stroke` is in the 24-unit viewBox. When an icon is drawn smaller, its stroke shrinks with it. To keep 1.5 px on screen, set `stroke = 1.5 × 24 / size`:

| Size | `stroke` prop | Visual stroke |
| --- | --- | --- |
| 12 | 3 | 1.5 px |
| 14 | 2.57 | 1.5 px |
| 16 | 2.25 | 1.5 px |
| 20 | 1.8 | 1.5 px |

## How the web uses it (Next.js)

**Recommended:** `@tabler/icons-react` with named imports, wrapped in one `Icon` component.

The wrapper is [`apps/web/components/icon.tsx`](../../apps/web/components/icon.tsx) (#40). Never render a Tabler icon without it.

```tsx
import { IconSearch } from '@tabler/icons-react';
import { Icon } from './icon';

<Icon as={IconSearch} />            // 16 px
<Icon as={IconSearch} size={20} />  // 12, 14, 16 or 20
```

It sets `size`, the stroke width (`1.5 × 24 / size`) and `aria-hidden`. Callers can't override size, stroke or color: the color is `currentColor`, taken from the parent's text token.

**Why not an inline SVG sprite:**
- **No build step.** Named imports already include only the icons we use, and Next.js optimizes the package by default.
- **Fewer moving parts.** A sprite adds a generated file, a `<use href>` indirection and cache handling.
- **Same code natively.** React components take `size`, `stroke` and `color` props like any other component.

A sprite only pays off for hundreds of different icons on one page, which Thrustq doesn't have. Pin the version in `package.json`, because icon names can change between major versions.

## Native (SwiftUI)

- Use `Image(systemName:)` with the mapping below.
- Use `.font(.body)` for 16 pt and `.imageScale(.small)` in chips.
- Use `.symbolRenderingMode(.monochrome)` and `.foregroundStyle` from the same color token.
- Status and priority icons stay custom (`Shape` or an asset catalog of SVGs) so they match the web.

## Custom icons (status and priority)

- **Grid.** Drawn on the same grid as Tabler: 24 units, scaled to 14 px (status) or 16 px (priority).
- **Stroke.** 1.5 px visual stroke with round caps and joins.
- **Statuses.**
  - Rings are 12 px outer diameter at 14 px.
  - Backlog is dashed.
  - In Progress and In Review add a pie fill (half and three quarters).
  - Done and Canceled are filled discs with a 1.5 px check or × in `surface/panel`.
  - Triage is a filled disc with a two-headed arrow, in `label/orange`; Duplicate is a filled disc with two slanted lines, in `status/canceled` (#708; not in Figma).
- **Priorities.**
  - Three 3 px bars with 1 px radius; filled bars in `text/secondary`, empty bars in `text/disabled`.
  - Urgent is a filled 12 px rounded square with "!".
  - No priority is three short dashes in `text/tertiary`.
- **Color.** Always a `status/*` or `priority/*` token, never the accent.
- **Meaning.** Shape carries the meaning; color only reinforces it.

## Mapping

Every icon used in the Figma components. All Tabler names were checked against `@tabler/icons@3.55.0` (each SVG exists on jsDelivr).

| Figma component | Used for | Tabler (`Icon…` in React) | SF Symbol | Notes |
| --- | --- | --- | --- | --- |
| `icon/my-issues` | Sidebar: My issues | `user-circle` (`IconUserCircle`) | `person.crop.circle` | |
| `icon/search` | Search issues, `/` | `search` (`IconSearch`) | `magnifyingglass` | |
| `icon/plus` | Create team, add in group header, Add sub-issue | `plus` (`IconPlus`) | `plus` | |
| `icon/create` | Create issue button (`C`) | `edit` (`IconEdit`) | `square.and.pencil` | On the primary button: `accent/on-button` |
| `icon/chevron-down` | Workspace menu, expanded team, expanded status group | `chevron-down` (`IconChevronDown`) | `chevron.down` | |
| `icon/chevron-right` | Collapsed team, collapsed status group | `chevron-right` (`IconChevronRight`) | `chevron.right` | |
| `icon/lock` | Private project | `lock` (`IconLock`) | `lock` | |
| `icon/filter` | Filter button | `filter-2` (`IconFilter2`) | `line.3.horizontal.decrease` | Lines, not a funnel |
| `icon/display` | Display button ([display options](components.md#display-options-694)) | `adjustments-horizontal` (`IconAdjustmentsHorizontal`) | `slider.horizontal.3` | Not in Figma (#694), SF Symbol to verify |
| `icon/mark-all` | "Mark all as seen" below 768 px ([layout](layout.md#breakpoints-web)) | `checks` (`IconChecks`) | `checkmark.circle` | Not in Figma (#694), SF Symbol to verify |
| `icon/hide` | Board column header: Hide column | `eye-off` (`IconEyeOff`) | `eye.slash` | Not in Figma (#694) |
| `icon/show` | Hidden columns: Show | `eye` (`IconEye`) | `eye` | Not in Figma (#694) |
| `icon/label` | "No label" group of a list or board | `tag` (`IconTag`) | `tag` | Not in Figma (#694) |
| `icon/list` | View switcher: List | `list` (`IconList`) | `list.bullet` | |
| `icon/board` | View switcher: Board | `layout-kanban` (`IconLayoutKanban`) | `rectangle.split.3x1` | The icon name is fine; the UI says "Board" (glossary) |
| `icon/project` | Project in the sidebar | `square-rounded` (`IconSquareRounded`) | `square` | Neutral placeholder until projects get colors |
| `icon/triage` | Triage project | `inbox` (`IconInbox`) | `tray` | The icon only; the word "inbox" is reserved (glossary) |
| `icon/notifications` | Inbox (sidebar, `⌘K`) | `bell` (`IconBell`) | `bell` | Not `inbox`: that icon is the Triage project's. Not in Figma (#436), SF Symbol to verify |
| `icon/subscribe` | Subscribe (issue header, `⌘K`) | `bell` (`IconBell`) | `bell` | The same bell as the Inbox: it is the action, not a place. Not in Figma (#442) |
| `icon/unsubscribe` | Unsubscribe (issue header, `⌘K`) | `bell-off` (`IconBellOff`) | `bell.slash` | Not in Figma (#442), SF Symbol to verify |
| `icon/notification-settings` | Notifications (workspace menu) | `bell-cog` (`IconBellCog`) | `bell.badge` | A bell with a cog, to tell it from the Inbox. Not in Figma (#442), SF Symbol to verify |
| `icon/profile` | Profile (workspace menu) | `user-edit` (`IconUserEdit`) | `person.text.rectangle` | A person with a pencil, to tell it from My issues and Members. Not in Figma (#585), SF Symbol to verify |
| `icon/webhook` | Webhooks (workspace menu, owners) | `webhook` (`IconWebhook`) | `point.3.connected.trianglepath.dotted` | Not in Figma (#446), SF Symbol to verify |
| `icon/theme` | Theme (workspace menu), "Change theme…" (`⌘K`) | `sun-moon` (`IconSunMoon`) | `circle.lefthalf.filled` | Not in Figma (#699), SF Symbol to verify |
| `icon/theme/*` (3) | The choices Light, Dark and System | `sun`, `moon`, `device-desktop` (`IconSun`, `IconMoon`, `IconDeviceDesktop`) | `sun.max`, `moon`, `desktopcomputer` | Not in Figma (#699), SF Symbol to verify |
| `icon/invite` | Invite people | `user-plus` (`IconUserPlus`) | `person.badge.plus` | |
| `icon/more` | More menu, the issue view's "⋯" | `dots` (`IconDots`) | `ellipsis` | |
| `icon/sync` | "Syncing…" indicator | `refresh` (`IconRefresh`) | `arrow.triangle.2.circlepath` | Spins only without reduced motion |
| `icon/sidebar` | Show or hide the sidebar | `layout-sidebar` (`IconLayoutSidebar`) | `sidebar.left` | |
| `icon/x` | Remove a filter chip (×), the command menu step chip (goes back a step) | `x` (`IconX`) | `xmark` | On page "Components" (`3:1794`), not in frame `1:89`. Tabler `x` checked on jsDelivr (3.55.0); SF Symbol to verify in the SF Symbols app, like the others |
| `icon/check` | Checked picker item | `check` (`IconCheck`) | `checkmark` | In `accent/text` on the item. On page "Components" (`4:2881`). Tabler `check` checked on jsDelivr (3.55.0) |
| `icon/user` | "Assign to me", "Unassigned" in the assignee picker | `user` (`IconUser`) | `person` | On page "Components" (`4:2883`). Tabler `user` checked on jsDelivr (3.55.0) |
| `icon/logout` | Sign out (workspace menu) | `logout` (`IconLogout`) | `rectangle.portrait.and.arrow.right` | On page "Components" (`7:4558`). Tabler `logout` checked on jsDelivr (3.55.0) |
| `icon/settings` | Settings tab (iPhone), settings entries | `settings` (`IconSettings`) | `gearshape` | `23:44024`. Tabler path checked on jsDelivr (3.55.0) |
| `icon/menu` | Open the drawer (phone web) | `menu-2` (`IconMenu2`) | `line.3.horizontal` | `23:44025`. Same check |
| `icon/chevron-left` | Back (phone screens) | `chevron-left` (`IconChevronLeft`) | `chevron.left` | `23:44026`. Same check |
| `icon/user-minus` | Remove a member (member menu, danger tone) | `user-minus` (`IconUserMinus`) | `person.badge.minus` | `7:4562`; shown in `danger/text` on the destructive item |
| `icon/copy` | Copy issue ID | `copy` (`IconCopy`) | `doc.on.doc` | `7:4564` |
| `icon/users` | Members (workspace menu) | `users` (`IconUsers`) | `person.2` | `15:7757`. Added 2026-12-07; Tabler `users` checked on jsDelivr (3.55.0) |
| `icon/link` | Copy link | `link` (`IconLink`) | `link` | `15:7758`. Added 2026-12-07; checked on jsDelivr (3.55.0) |
| `icon/sparkles` | Copy prompt (menu, `⌘K`, issue header button) | `sparkles` (`IconSparkles`) | `sparkles` | `15:7759`. Added 2026-12-07; checked on jsDelivr (3.55.0) |
| `icon/calendar` | Due date (board card details, issue properties) | `calendar` (`IconCalendar`) | `calendar` | `15:7760`. Added 2026-12-07; checked on jsDelivr (3.55.0). Drawn at 14 px on cards |
| `icon/calendar-overdue` | A due date that has passed while the issue is open, on list rows and board cards, so that it doesn't rest on the color (#702) | `calendar-exclamation` (`IconCalendarExclamation`) | `calendar.badge.exclamationmark` | No Figma component yet. Drawn at 14 px, in `danger/text` |
| `icon/subtask` | Sub-issue count on board cards, "Add existing issue…" (#451) | `subtask` (`IconSubtask`) | `list.bullet.indent` | `15:7761`. Added 2026-12-07; checked on jsDelivr (3.55.0). Drawn at 14 px on cards |
| `icon/blocked` | Blocked mark on list rows and board cards (P15, #429), "Mark as blocked by…", "Mark as blocking…" | `ban` (`IconBan`) | `nosign` | No Figma component yet (relations have no frame). Drawn at 14 px on rows and cards, 16 px in menus |
| `icon/arrow-merge` | Mark as duplicate of… (#429) | `arrow-merge` (`IconArrowMerge`) | `arrow.triangle.merge` | No Figma component yet. "Relate to…" uses `icon/link` |
| `icon/corner-left-up` | Set parent… (#451) | `corner-left-up` (`IconCornerLeftUp`) | `arrow.turn.left.up` | No Figma component yet (no frame) |
| `icon/unlink` | Remove parent (#451) | `unlink` (`IconUnlink`) | `link.badge.minus` | No Figma component yet (no frame) |
| `icon/alert-triangle` | Error and warning (#36, #39) | `alert-triangle` (`IconAlertTriangle`) | `exclamationmark.triangle` | `7:4559` |
| `icon/info-circle` | Information (#36) | `info-circle` (`IconInfoCircle`) | `info.circle` | `7:4560` |
| `icon/cloud-off` | Offline (#39) | `cloud-off` (`IconCloudOff`) | `icloud.slash` | `7:4561` |
| `icon/message` | Comments (#38), comment count on board cards | `message` (`IconMessage`) | `bubble.left` | `7:4563`. Reused for the card's comment count instead of adding `message-circle` |
| `dot/label` | Label color in pickers | custom | `circle.fill` | 8 px dot (`4:3139`), fill bound to a `label/*` color. A helper, not an icon: the picker's leading slot takes it like an icon |
| `icon/status/*` (8) | Statuses | custom | custom | See "Custom icons" |
| `icon/priority/*` (5) | Priorities | custom | custom | See "Custom icons" |

## Figma

- The 31 general `icon/*` components (16 in frame "Components" `1:89`, plus `icon/x`, `icon/check`, `icon/user`; from #35 `icon/logout`, `icon/user-minus`, `icon/copy`, `icon/alert-triangle`, `icon/info-circle`, `icon/cloud-off`, `icon/message`; and on 2026-12-07 `icon/users`, `icon/link`, `icon/sparkles`, `icon/calendar`, `icon/subtask`, all on page "Components") use the Tabler outline paths, scaled from 24 to 16 units, with a 1.5 px stroke bound to `text/secondary` and round caps and joins. Component names didn't change, so every instance updated in place.
- **Limit:** Figma doesn't scale strokes when an instance is resized. A 20 px icon in Figma needs its stroke set by hand (1.5 px), or a 20 px variant.
- New icons come from the official Tabler Figma plugin, at 16 px with stroke 1.5 px, wrapped in a 16 × 16 `icon/<name>` component. Add the icon to the mapping table above in the same change.
