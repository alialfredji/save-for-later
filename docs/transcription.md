# Voice transcription

The note editor supports two transcription modes. Both keep the editor usable
while recording and insert the finished transcript at the current cursor. If the
editor is not focused, the transcript is appended to the note.

## Architecture

### On-device

```text
iPhone microphone -> Apple speech recognition -> note editor
```

This mode requires microphone permission and a supported on-device recognition
language. Audio is not sent to Supabase or Groq.

### Groq Cloud

```text
iPhone -> Supabase transcribe-audio Edge Function -> Groq Speech to Text
```

During local development, the Edge Function runs on the development Mac. Groq
still runs remotely. The function authenticates the Supabase user, limits the
upload, protects the Groq API key, and sends the audio to Groq's
`whisper-large-v3-turbo` model.

Do not call Groq directly from the mobile app. A secret included in a mobile
bundle can be extracted.

## Relevant files

- `mobile/App.js`: recording UI, mode selection, Apple recognition, and transcript insertion.
- `mobile/lib/supabase.js`: authenticated audio upload to the Edge Function.
- `mobile/app.json`: microphone and speech-recognition native permissions.
- `supabase/functions/transcribe-audio/index.ts`: authenticated Groq proxy.
- `mobile/.env.local`: local Supabase URL and public client key.
- `supabase/.env.local`: server-only Groq key.

Both `.env.local` files are ignored by Git. Never put `GROQ_API_KEY` in an
`EXPO_PUBLIC_*` variable or in `mobile/.env.local`. Rotate any key that has ever
been committed.

## First-time local setup

### 1. Install dependencies

From the project root:

```bash
npm install
npm --prefix mobile install
```

### 2. Start Supabase

Start the Docker-based local stack and apply pending migrations:

```bash
npm run supabase:start
npx supabase migration up
```

Inspect its addresses and public keys when needed:

```bash
npm run supabase:status
```

### 3. Configure the mobile client

```bash
cp mobile/.env.example mobile/.env.local
ipconfig getifaddr en0
```

For an iPhone, configure `mobile/.env.local` with the Mac's LAN address:

```dotenv
EXPO_PUBLIC_SUPABASE_URL=http://YOUR_MAC_LAN_IP:55321
EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=YOUR_LOCAL_PUBLISHABLE_OR_ANON_KEY
```

The iPhone and Mac must be on the same Wi-Fi network. `127.0.0.1` works in the
iOS simulator but points back to the phone when used on a physical device.

### 4. Configure the server-only Groq key

```bash
cp supabase/.env.example supabase/.env.local
```

Set the key in `supabase/.env.local`:

```dotenv
GROQ_API_KEY=YOUR_GROQ_API_KEY
```

### 5. Serve the Edge Function

In a separate terminal from the project root:

```bash
npm run supabase:functions
```

Keep this process running. Function changes are reloaded locally.

### 6. Build the native iOS app

Expo Go cannot load the speech-recognition native module. Connect and trust the
iPhone, enable Developer Mode, then run:

```bash
cd mobile
npx expo prebuild --platform ios
cd ..
npm run mobile:ios:device
```

Select the physical iPhone when prompted. Run `prebuild` and rebuild again after
changing native dependencies, plugins, or permission configuration.

## Repeat development workflow

Run these in separate terminals:

```bash
# Terminal 1
npm run supabase:start
```

```bash
# Terminal 2
npm run supabase:functions
```

```bash
# Terminal 3
npm run mobile:start
```

Open the installed development app on the iPhone. A new native build is not
needed for ordinary JavaScript changes.

## Test checklist

1. Open a new note and tap the microphone icon above the keyboard.
2. Confirm that the app offers **On-device**, **Groq Cloud**, and **Cancel**.
3. Start an on-device recording, continue typing, then stop. Confirm that the
   transcript appears at the cursor.
4. Hide the keyboard while recording and stop. Confirm that the recording controls
   remain available and the transcript is appended to the note.
5. Start another recording and tap Cancel. Confirm that a destructive confirmation
   appears and no transcript is inserted after cancellation.
6. Repeat the insertion and cancellation tests with Groq Cloud.

## Troubleshooting

### Native module or permission error

Do not use Expo Go. Run `npx expo prebuild --platform ios`, then rebuild with
`npm run mobile:ios:device`.

### Network request failed on the phone

Confirm that the phone and Mac share a network, that
`EXPO_PUBLIC_SUPABASE_URL` uses the current Mac LAN IP, and that macOS firewall
or a VPN is not blocking port `55321`.

### Cloud transcription is not configured

Confirm that `supabase/.env.local` contains `GROQ_API_KEY`, then restart
`npm run supabase:functions`.

### Unauthorized response

Confirm anonymous sign-ins are enabled in `supabase/config.toml`, restart the
local Supabase stack, and reopen the mobile app so it can create a fresh session.

### On-device recognition is unavailable

The selected iPhone language may not have a downloadable Apple recognition
model. Install the relevant language in iOS settings or use Groq Cloud.

## Production deployment

Local Supabase is sufficient for development. When the app must work away from
the development Mac, link a hosted Supabase project, configure the server secret,
and deploy:

```bash
npx supabase secrets set GROQ_API_KEY=YOUR_GROQ_API_KEY
npx supabase functions deploy transcribe-audio
```

Update the mobile build environment to use the hosted Supabase URL and
publishable key. The mobile application should never receive the Groq secret.
