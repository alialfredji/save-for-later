# 2026 Mobile Application

## Requirements

- Node.js
- Docker Desktop, OrbStack, Podman, Colima, or Rancher Desktop
- About 7 GB of available RAM for the local Supabase stack

## Mobile

```bash
cd mobile
npm install
npm start
```

```bash
npm run ios
npm run android
npm run web
```

### Test saved items

Start Supabase, apply migrations, and open the iOS simulator:

```bash
npm run supabase:start
npx supabase migration up
cd mobile
npm run ios
```

Tap **Add new**, write enough text to scroll, use **Tab**, save, then close and
reopen the app. The saved item should still be listed. Pull down on the list to
reload it from Supabase.

### Test on a physical phone with Expo Go

Install Expo Go from the App Store or Play Store. Put the phone and computer on
the same Wi-Fi network, then get the computer's LAN address:

```bash
ipconfig getifaddr en0
```

In `mobile/.env.local`, replace `127.0.0.1` in `EXPO_PUBLIC_SUPABASE_URL` with
that address. Then run:

```bash
cd mobile
npx expo start --lan
```

Scan the QR code with the iPhone Camera app or Expo Go on Android. Keep the
local Supabase stack and the Expo process running while testing. To test against
a hosted Supabase project instead, use its URL and publishable key and enable
anonymous sign-ins in the project's Authentication settings.

## Supabase locally

Run from the project root:

```bash
npm install
npm run supabase:start
```

Studio: http://localhost:55323

```bash
npm run supabase:status
npx supabase migration new create_profiles
npm run supabase:reset
npx supabase functions new my-function
npx supabase functions serve my-function
npm run supabase:stop
```

Use the local API URL and keys shown by `npm run supabase:status` in the mobile app's local environment file.

Copy `mobile/.env.example` to `mobile/.env.local`, then set the project URL and
publishable key. Never put the Supabase secret key in the mobile app. For a
physical device, replace `127.0.0.1` with your computer's LAN IP address.

## Link and push to hosted Supabase

Create a hosted project and copy its project reference, then run:

```bash
npx supabase login
npx supabase link --project-ref YOUR_PROJECT_REF
npx supabase db push --dry-run
npx supabase db push
```

Deploy an Edge Function when needed:

```bash
npx supabase functions deploy my-function
```

Commit `supabase/config.toml`, `supabase/migrations/`, `supabase/functions/`, and `supabase/seed.sql` when those files exist. Do not commit local secrets.
