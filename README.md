# Later.

A local-first Expo application backed by a small Fastify API, PostgreSQL 16,
durable local media storage, and optional Groq speech-to-text.

```text
Expo app -> HTTPS + bearer token -> Fastify API -> PostgreSQL
                                      |-> media archive
                                      `-> Groq transcription
```

The mobile app owns capture and platform normalization. The API is the only
component that accesses PostgreSQL, Groq, or archived files.

## Requirements

- Node.js 22
- npm
- Docker Desktop, OrbStack, Podman, Colima, or Rancher Desktop
- Xcode and an iPhone with Developer Mode for physical-device tests
- a Groq API key only when testing cloud transcription

## First-time local setup

Install dependencies:

```bash
npm install
npm --prefix api install
npm --prefix mobile install
```

Create the server configuration:

```bash
cp api/.env.example api/.env
openssl rand -hex 32
```

Put the generated value in `API_TOKEN` in `api/.env`. Set
`GROQ_API_KEY` there only when cloud transcription is required. Never put either
secret in an `EXPO_PUBLIC_*` variable.

Start PostgreSQL and the API, then apply migrations:

```bash
npm run db:up
npm run db:migrate
```

Check liveness:

```bash
curl http://127.0.0.1:3000/health
```

The response is `{"status":"ok"}`. Authenticated routes additionally require
`Authorization: Bearer <API_TOKEN>`.

## Mobile development

Copy the public mobile configuration:

```bash
cp mobile/.env.example mobile/.env.local
```

For the iOS simulator, use:

```dotenv
EXPO_PUBLIC_API_URL=http://127.0.0.1:3000
```

The token is entered in the app's connection settings. It is stored in iOS
Keychain for the native app and in browser local storage for the web app. It
must not be added to `mobile/.env.local`, source code, or `app.json`.

Build the native app once:

```bash
cd mobile
npm ci
npx expo prebuild --clean --platform ios
cd ..
npm run mobile:ios:device
```

To install **Later Dev** beside the production app, build with the dev variant:

```bash
cd mobile
npm ci
APP_VARIANT=dev npx expo prebuild --clean --platform ios
APP_VARIANT=dev npx expo run:ios --device --configuration Release
```

The default app configuration keeps the production name and bundle ID. Later Dev
has its own API settings and Keychain entry.

Install dependencies before prebuilding so CocoaPods includes every native
module. After adding or updating a native dependency, rerun prebuild with
`--clean` before building the iOS app.

Expo Go cannot load the speech-recognition native module. For later
JavaScript-only changes, keep the API running and use:

```bash
npm run mobile:start
```

See [Physical iPhone testing](docs/phone-testing.md) for the complete setup and
acceptance checklist. See [Voice transcription](docs/transcription.md) for both
transcription modes.

To install the latest local Release build on a connected iPhone, including the
iOS share extension, run `npm run mobile:ios:release:device` from the repo root.
The script uses the paid goldenglow ab Apple team; see the
[release install notes](docs/phone-testing.md#release-install-on-the-goldenglow-ab-team)
for signing and renewal.

## Common commands

```bash
npm run db:up          # build and start API + PostgreSQL
npm run db:migrate     # apply checked-in SQL migrations
npm run db:logs        # follow API and PostgreSQL logs
npm run db:down        # stop the local stack
npm run api:dev        # run API directly for development
npm run api:test       # API tests
npm run check          # API and mobile validation
npm run lint
npm run format:check
```

Inspect PostgreSQL without exposing its port publicly:

```bash
docker compose --env-file api/.env -f api/docker-compose.yml \
  exec postgres psql -U postgres -d save_for_later
```

## Production

Deploy `api/docker-compose.yml` behind the existing HTTPS reverse proxy. Keep
PostgreSQL private, mount a persistent `MEDIA_ROOT`, and back up the database
dump and media directory as one generation. Record the deployed PostgreSQL image
digest so a restore can use the same version.

Provision a different random production `API_TOKEN` directly on the server and
enter it on trusted devices. Do not commit production environment files or copy
server secrets into a mobile build.

Historical data import is documented in
[Historical data migration](docs/historical-data-migration.md). The legacy
service stays read-only for 30 days after verified cutover and is retired only
after a successful restore test and explicit owner approval.

Local MCP development and client setup are documented in
[MCP development runbook](docs/mcp-local-runbook.md).

## Troubleshooting

- **Phone cannot connect:** use the Mac's LAN IP rather than `127.0.0.1`, keep
  both devices on the same Wi-Fi, keep `API_BIND_ADDRESS=0.0.0.0` for physical
  phone development, restart the stack, and allow the API port through the firewall.
- **Unauthorized:** paste the exact `API_TOKEN` from the server environment into
  the app's connection settings. Do not add it to a public environment variable.
- **Cloud transcription unavailable:** set `GROQ_API_KEY` in `api/.env`
  and restart the API.
- **Native speech module unavailable:** rerun Expo prebuild and reinstall the
  development build; do not use Expo Go.
- **Archived image missing:** inspect the media job and API logs. The original
  source URL remains available as a rendering fallback.
