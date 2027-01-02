# The mobile app

`apps/mobile` (`@thrustq/mobile`) is a first version of Thrustq for phones: Expo and React Native, iOS first, Android builds too. It is a UI client like the web app ([ADR 0001](../architecture/decisions/0001-native-apps-approach.md)): every rule and permission check is the API's. The components are [Lurt Native](https://www.npmjs.com/package/@lurtia/lurt-native) with the teal accent of the web app.

It is not published to any store. You build it yourself and install it on your own device.

## What it does

- Signs in to any Thrustq instance, yours or self-hosted.
- **My issues** (open, closed or all), **Projects**, **Teams** and **Search**.
- **Inbox**: your notifications about issues, newest first under the days they are from, with the unread count on the tab. Tap one to open its issue, which marks it read. Swipe it to mark it read or unread, or to archive it; the **Archive** segment takes it back. **Mark all as read** is in the title bar. Pull to refresh; it also asks again every minute. Notifications about documents and initiatives, snoozing, deleting and filters are in the web app only.
- An issue with its description, properties, sub-issues, relations and comments; writing a comment.
- Creating and editing an issue; changing status, priority and assignee in place. Leaving an edit with unsaved changes asks first.
- Light and dark, following the device or set in Settings.

It needs a connection: there is no offline copy, and no push notifications. The archive, marking unread and the time order of the Inbox need an instance as new as the app; an older one lists unread first, and refuses the other two.

## Signing in

Give the address you open Thrustq at, for example `tasks.example.com`. The app asks `<address>/api`, so both the web app's address and the API's own work. Without `https://` or `http://` it is https; plain http is accepted only for this machine and private networks (`localhost`, `192.168.x.x`, `10.x.x.x`, `*.local`).

Two ways in:

| Way | What happens | Signing out |
| --- | --- | --- |
| Email and code | The app signs in like a browser, makes an [API token](api-tokens.md) named after the device (read and write, one workspace, one year), and ends the browser session. | The token is revoked. |
| Paste an API token | A token you made in the web app, in **Settings → API tokens**. With a read token the app changes nothing. | The app forgets it. The token keeps working until you revoke it. |

The only credential the app keeps is the token, in the Keychain (iOS) or the Keystore (Android), readable only on this device while it is unlocked. One sign-in is one workspace; sign out to change it.

## Run it

You need Node.js 26, pnpm and, for iOS, Xcode with CocoaPods. The native projects `ios/` and `android/` are generated and not committed. The app has native code of its own, so Expo Go cannot run it.

```bash
pnpm install
pnpm run prepare:shared
pnpm --filter @thrustq/mobile ios        # build and start on a simulator, with the dev server
pnpm --filter @thrustq/mobile android    # the same on an emulator (needs the Android SDK and a JDK)
```

To try it against your own machine, [run Thrustq locally](setup.md#run-it-locally) and sign in to `http://localhost:3000` from a simulator. The sign-in code is in the API's log. An Android emulator reaches your machine as `10.0.2.2`.

### A Release build on your iPhone

The bundle identifier is `com.hagrid862.thrustq`. To sign with your own team, change it in `app.json` if it is taken.

```bash
cd apps/mobile
pnpm exec expo prebuild --platform ios
xcodebuild -workspace ios/Thrustq.xcworkspace -scheme Thrustq -configuration Release \
  -destination 'id=<device udid>' -derivedDataPath ios/build \
  DEVELOPMENT_TEAM=<team id> CODE_SIGN_STYLE=Automatic -allowProvisioningUpdates build
xcrun devicectl device install app --device <device udid> ios/build/Build/Products/Release-iphoneos/Thrustq.app
```

`xcrun devicectl list devices` shows the identifier of a connected phone. An Android release build blocks plain http, so it needs an instance over https.

## Tests

```bash
pnpm --filter @thrustq/mobile test        # Jest
pnpm --filter @thrustq/mobile typecheck
```

Both are part of `pnpm test` and `pnpm typecheck`, so CI runs them. CI does not build the native apps.

## Layout

| Path | What it is |
| --- | --- |
| `app/` | The screens, one file a route ([Expo Router](https://docs.expo.dev/router/introduction/)). |
| `src/api/` | The HTTP client and the queries. |
| `src/auth/` | Sign-in, sign-out and the stored session. |
| `src/features/`, `src/ui/` | The parts of the issue screens and shared components. |
| `global.css` | The Lurt Native theme with the teal accent. |

Types come from `@thrustq/shared` and are imported as types only, so the app bundles none of its code.
