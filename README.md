# Later.

A personal save-for-later app: share a link or write a note on your phone, and keep it in your own database.

- For people who save posts and links all day and want one private place to find them again.
- Captures links from X, Threads, Instagram, TikTok, LinkedIn, Reddit, Substack, YouTube and ordinary web pages.
- Archives images and media, and can transcribe voice and video.
- Runs on your own server. The phone talks only to your API.

![Home screen](screenshots/later-dev/01-home-light.png)

## Quick start

Needs Node.js 22, npm and Docker (or OrbStack, Podman, Colima, Rancher Desktop).

```bash
npm install
npm --prefix api install
npm --prefix mobile install

cp api/.env.example api/.env
openssl rand -hex 32   # put this value in API_TOKEN in api/.env

npm run db:up
npm run db:migrate
curl http://127.0.0.1:3000/health   # {"status":"ok"}
```

Then build the iOS app. See [Setup and operations](docs/setup.md#mobile-development).

## Usage

- Save from the iOS share sheet, or paste a link in the app.
- Write your own notes, with images.
- Sort notes into lists and tags, filter by platform, and search.
- Record voice notes. Transcription runs on the phone or through Groq (optional API key).
- Query and add notes from an AI client through the built-in MCP server (`/mcp`).

Common commands:

```bash
npm run db:up          # build and start API + PostgreSQL
npm run db:down        # stop the local stack
npm run api:dev        # run the API directly
npm run check          # API and mobile validation
npm run mobile:start   # start the Expo dev client
```

## How it works

```text
Expo app -> HTTPS + bearer token -> Fastify API -> PostgreSQL
                                      |-> media archive
                                      `-> Groq transcription
```

The mobile app captures and cleans up the shared item.
The API is the only part that touches the database, Groq or stored files.

## Docs

- [Setup and operations](docs/setup.md): full setup, iPhone builds, production, troubleshooting
- [Physical iPhone testing](docs/phone-testing.md)
- [Voice transcription](docs/transcription.md)
- [MCP runbook](docs/mcp-local-runbook.md)
- [Historical data migration](docs/historical-data-migration.md)

Status: personal project in active use. Built for one owner, not a hosted service.

## License

See [LICENSE](LICENSE).
