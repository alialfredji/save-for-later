# Voice transcription

The note editor supports on-device Apple speech recognition and optional Groq
cloud transcription. Both modes keep the editor usable while recording and
insert the result at the cursor, or append when the editor is not focused.

## Architecture

```text
On-device: iPhone microphone -> Apple speech recognition -> note editor
Cloud:     iPhone -> authenticated Fastify API -> Groq Speech to Text
```

On-device audio remains on the phone. Cloud audio is sent as one authenticated
multipart upload to `POST /v1/transcriptions`. The API validates the upload,
enforces the 25 MB limit and transcription rate limit, calls Groq's
`whisper-large-v3-turbo` model, returns trimmed text, and removes temporary data.

The API must never log audio bytes, transcript text, authorization headers, or
secrets. `GROQ_API_KEY` belongs only in the API environment.

## Relevant files

- `mobile/App.js`: recording UI, mode selection, and transcript insertion
- `mobile/lib/api.js`: authenticated multipart upload
- `mobile/app.json`: microphone and speech-recognition permissions
- `api/src/routes/transcriptions.ts`: validation and Groq proxy
- `api/.env`: server-only configuration and Groq key
- `mobile/.env.local`: non-secret development API URL

## Local setup

```bash
npm install
npm --prefix api install
npm --prefix mobile install
cp api/.env.example api/.env
cp mobile/.env.example mobile/.env.local
```

Set `GROQ_API_KEY` and a random `API_TOKEN` in `api/.env`. Set only the
non-secret URL in `mobile/.env.local`:

```dotenv
EXPO_PUBLIC_API_URL=http://127.0.0.1:3000
```

Use the Mac's LAN address instead of `127.0.0.1` on a physical phone. Enter the
token in the app's connection settings so SecureStore can place it in Keychain.

Start the stack and mobile bundler in separate terminals:

```bash
npm run db:up
npm run db:migrate
```

```bash
npm run mobile:start
```

Install a native build before testing speech recognition:

```bash
cd mobile
npx expo prebuild --platform ios
cd ..
npm run mobile:ios:device
```

## Test checklist

1. Tap the microphone in a new note and confirm **On-device**, **Groq Cloud**,
   and **Cancel** are offered.
2. Record on-device while typing, then stop. Confirm insertion at the cursor.
3. Record again, hide the keyboard, and stop. Confirm the controls remain and
   the transcript is appended.
4. Cancel a recording and confirm that no transcript is inserted.
5. Repeat the insertion and cancellation cases with Groq Cloud.
6. Temporarily enter a wrong API token. Confirm cloud transcription reports an
   authorization error without exposing either token.
7. Restore the token, retry, and confirm transcription succeeds.

## Troubleshooting

- **Native module or permission error:** do not use Expo Go. Re-run prebuild and
  reinstall the development build.
- **Network request failed:** confirm the phone and Mac share a network, use the
  Mac's current LAN IP, and check firewall or VPN rules.
- **Cloud transcription is unavailable:** confirm `GROQ_API_KEY` is present in
  `api/.env`, then restart the API.
- **Unauthorized:** make the SecureStore token match `API_TOKEN` exactly.
- **On-device recognition unavailable:** install the relevant iOS recognition
  language/model or use Groq Cloud.

Production cloud transcription uses the same API route behind HTTPS. No Groq
secret or long-lived bearer token is compiled into the app bundle.
