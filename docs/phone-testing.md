# Physical iPhone testing

This checklist validates the Fastify/PostgreSQL migration on a real iPhone,
including local-first behavior, authentication, cloud transcription, and archived
media.

## Release install on the goldenglow ab team

Connect and unlock the iPhone, then run from the repository root:

```bash
npm run mobile:ios:release:device
```

The script installs locked dependencies, regenerates the Expo iOS project,
builds in Release mode, signs **both** the app and its `expo-sharing` extension,
checks that the extension is packaged, installs the app, and launches it. It
selects the only paired physical iPhone and checks that Xcode can connect to it;
pass a UDID after `--` if more than one is paired. The configured goldenglow ab
team is `63UWL8724Q`, and both targets use the
`group.com.goldenglow.saveforlater` App Group. Keep the
`expo-sharing` plugin enabled in `mobile/app.json`; omitting it makes the app
launch but removes Later. from the iOS share sheet.

If the phone locks during the build, installation still completes. Unlock it
and open Later. manually.

Xcode must be signed in to the Apple Account for the goldenglow ab team when it
needs to create or renew provisioning profiles. The script prints the installed
profile's exact expiration. If iOS
blocks the first launch, trust **Ali Alfredji** in Settings > General > VPN &
Device Management on the iPhone, then open the app again.

The script never uninstalls the existing app. An update signed by a different
team cannot replace it, and uninstalling would remove local notes. Back up the
app data before the one-time move from the old Personal Team (`U8982BBD59`).
That move also requires entering the API token again because it is stored in
the iOS Keychain. Future updates signed by the same goldenglow ab team keep
the app's local data in place.

## 1. Prepare the Mac

Install Node.js 22, npm, Xcode, and a Docker-compatible runtime. Connect the
iPhone by cable once, trust the Mac, and enable Developer Mode on the phone.

From the repository root:

```bash
npm install
npm --prefix api install
npm --prefix mobile install
cp api/.env.example api/.env
cp mobile/.env.example mobile/.env.local
```

Generate a development bearer token:

```bash
openssl rand -hex 32
```

Set that value as `API_TOKEN` in `api/.env`. Set `GROQ_API_KEY` there
only if cloud transcription will be tested. Keep both values off screen shares,
shell history where practical, and every `EXPO_PUBLIC_*` variable.

## 2. Configure the phone URL

Find the Mac's Wi-Fi address:

```bash
ipconfig getifaddr en0
```

Set only the URL in `mobile/.env.local`:

```dotenv
EXPO_PUBLIC_API_URL=http://YOUR_MAC_LAN_IP:3000
```

`127.0.0.1` is correct for the simulator but points at the phone itself on a
physical device. The Mac and phone must share a network, and the firewall must
allow the API port. Use the production HTTPS URL instead when testing away from
the Mac's LAN.

## 3. Start and verify the backend

For physical-phone development, leave `API_BIND_ADDRESS=0.0.0.0` in
`api/.env`. This publishes only the authenticated API port to the local network;
PostgreSQL remains bound to `127.0.0.1`. Use a trusted network and stop the stack
when testing is finished. Production deployments behind a reverse proxy should
set `API_BIND_ADDRESS=127.0.0.1`.

```bash
npm run db:up
npm run db:migrate
curl http://127.0.0.1:3000/health
curl -H "Authorization: Bearer YOUR_DEVELOPMENT_TOKEN" \
  http://127.0.0.1:3000/v1/saved-items
```

The health response must be `{"status":"ok"}`; the authenticated list must be
JSON. A request with a deliberately wrong token must return `401` without
revealing configuration or credentials.

## 4. Install the development build

Expo Go cannot load the required native speech module:

```bash
cd mobile
npm ci
npx expo prebuild --clean --platform ios
cd ..
npm run mobile:ios:device
```

Select the trusted iPhone when prompted. Rebuild after native dependency,
permission, or Expo plugin changes; install dependencies before regenerating
the native project so CocoaPods links new modules. JavaScript-only changes need
only:

```bash
npm run mobile:start
```

Open the installed development app. In connection settings, enter the same API
URL and token. The app stores the token in iOS Keychain via SecureStore.

## 5. Core acceptance test

1. Create a personal note. Confirm it appears immediately before any refresh.
2. Add tags and annotation text, save, pull to refresh, and confirm both survive.
3. Force-quit and reopen the app. Confirm the note appears from local storage.
4. Enable Airplane Mode, create another note, edit it, and add tags. Confirm all
   changes remain visible and survive a restart.
5. Disable Airplane Mode. Wait for queue retry or trigger refresh and confirm the
   item synchronizes once, in order, without duplication.
6. Share a generic web link and one representative URL from each supported
   platform: YouTube, Instagram, TikTok, LinkedIn, Threads, and X.
7. Confirm every share appears immediately, then enriches without refresh.
   Missing public fields may be absent; they must not appear as fabricated zeroes.
8. For image/video items, confirm ordered media remains ordered. After archival,
   confirm the UI prefers the authenticated archived image while retaining the
   provider URL as fallback.
9. Retry a partial or failed capture. Confirm annotation and tags are unchanged.
10. Delete an item and refresh. Confirm it remains deleted. Shared archived bytes
    may remain for later garbage collection.

## 6. Transcription and failure paths

Follow [Voice transcription](transcription.md) for cursor insertion, keyboard,
cancel, on-device, and Groq tests. Also verify:

- the wrong API token yields an understandable unauthorized state;
- stopping the API leaves local changes queued rather than lost;
- restarting the API drains the queue without duplicate creates;
- a failed media download does not block saving or erase its source URL;
- logs contain request IDs and statuses but no token, audio, transcript, or
  remote response body.

## 7. Final checks

Run from the repository root:

```bash
npm run check
npm run lint
npm run format:check
npm run api:test
```

Record the app build, API commit, PostgreSQL image digest, test date, and any
partial platform captures. Production acceptance also requires a paired database
and media backup plus a successful restore test.
