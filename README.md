# 2026 Mobile Application

## Requirements

- Node.js
- Docker Desktop, OrbStack, Podman, Colima, or Rancher Desktop
- About 7 GB of available RAM for the local Supabase stack
- Xcode and an iPhone with Developer Mode enabled for native transcription tests
- A Groq API key for optional cloud transcription

## Mobile

```bash
cd mobile
npm install
npm start
```

Voice transcription uses native modules and does not work in Expo Go. The
complete architecture, local setup, test checklist, and troubleshooting guide is
in [Voice transcription](docs/transcription.md).

For the first native build:

```bash
cd mobile
npx expo prebuild --platform ios
cd ..
npm run mobile:ios:device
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

### Test on a physical iPhone

Put the phone and computer on the same Wi-Fi network, then get the computer's
LAN address:

```bash
ipconfig getifaddr en0
```

In `mobile/.env.local`, replace `127.0.0.1` in `EXPO_PUBLIC_SUPABASE_URL` with
that address. Install the development build once with
`npm run mobile:ios:device`. For later JavaScript-only changes, run:

```bash
npm run mobile:start
```

Open the installed development app. Keep the local Supabase stack, Edge Function,
and Expo process running while testing. Rebuild after changing native dependencies
or permissions. See [Voice transcription](docs/transcription.md) for the complete
workflow.

## Supabase locally

Run from the project root:

```bash
npm install
npm run supabase:start
```

Studio: http://localhost:55323

### Query the local database

For a graphical interface, open [Supabase Studio](http://localhost:55323) and
use the Table Editor or SQL Editor.

To open an interactive PostgreSQL shell:

```bash
rtk proxy psql "postgresql://postgres:postgres@127.0.0.1:55322/postgres"
```

For example:

```sql
select * from public.saved_items limit 20;
```

Run a query directly from the terminal with `-c`:

```bash
rtk proxy psql "postgresql://postgres:postgres@127.0.0.1:55322/postgres" \
  -c "select * from public.saved_items limit 20;"
```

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

### Groq Cloud transcription

The mobile app sends cloud recordings to the authenticated `transcribe-audio`
Edge Function. See [Voice transcription](docs/transcription.md) for local setup.
When moving to hosted Supabase, keep the Groq key on the server and deploy:

```bash
npx supabase secrets set GROQ_API_KEY=YOUR_GROQ_API_KEY
npx supabase functions deploy transcribe-audio
```
