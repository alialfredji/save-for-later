# Developer notes

Current setup and test commands live in [README.md](README.md). The full
physical-device procedure is in [docs/phone-testing.md](docs/phone-testing.md).

Useful local commands:

```bash
npm run db:up
npm run db:migrate
npm run mobile:start
npm run check
```

Keep `API_TOKEN`, `DATABASE_URL`, and `GROQ_API_KEY` server-side. The phone
stores its API token in iOS Keychain through SecureStore; it is never an
`EXPO_PUBLIC_*` value.

Open ideas, not current setup instructions:

- browser extension for saving items;
- an MCP server for querying saved notes;
- image attachments on personal notes.
