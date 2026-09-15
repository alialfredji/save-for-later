# MCP test setup, clients, and removal

The MCP code is merged into `main`. The running disposable test setup remains in the worktree `../2026-mobile-application-mcp` on `codex/mcp-server`. Its PostgreSQL container `save-for-later-mcp-postgres` listens at `127.0.0.1:5544`; the API listens at `127.0.0.1:3190`, with MCP at `http://127.0.0.1:3190/mcp`. The ignored `api/.env` contains separate database, API, and MCP credentials. The data and media in this worktree are separate from the main app. Never put `API_TOKEN` in an MCP client.

## Run or check the stack

From the worktree root:

```sh
docker start save-for-later-mcp-postgres
cd api
PATH="$HOME/.nvm/versions/node/v22.11.0/bin:$PATH" npm install
PATH="$HOME/.nvm/versions/node/v22.11.0/bin:$PATH" npm run migrate
PATH="$HOME/.nvm/versions/node/v22.11.0/bin:$PATH" npm run dev
```

Keep that terminal open. The API requires Node 22 or newer. In another terminal, `cd api` and run `PATH="$HOME/.nvm/versions/node/v22.11.0/bin:$PATH" node --env-file=.env --import tsx test/mcp-integration.ts` to verify transport, auth, image, reads, writes, search, archive, and errors. It creates test items in the disposable database. `/health` on port 3190 should return `{"status":"ok"}`. PostgreSQL uses volume `save-for-later-mcp-postgres-data`.

## Codex terminal and desktop

Already configured on this Mac: the global `save-for-later-local` entry in `~/.codex/config.toml` points at the local URL. Its `http_headers_helper` invokes `scripts/mcp-auth-header.mjs`, which reads the private `api/.env` when connecting. The token is absent from shared config and no environment export is needed. Write tools use `default_tools_approval_mode = "writes"`.

Run `codex mcp get save-for-later-local`, then start `codex` and type `/mcp` in a new conversation. Find `save-for-later-local` and its ten tools. In the Codex/ChatGPT desktop app on this same host, restart the app after the configuration change, check **Settings → MCP servers** for the enabled entry, and type `/mcp` in a new task. Do not add a duplicate. If the helper fails, check that the worktree, `api/.env`, and API listener still exist. The CLI and desktop share the local MCP config, as described in [OpenAI's MCP guide](https://learn.chatgpt.com/docs/extend/mcp?surface=cli).

The actual Codex CLI was tested with `search_notes(limit: 1)` and returned one item successfully. Desktop discovery still needs a restart and UI check in the user's app session.

To reproduce on another Mac: create fresh private credentials, run `codex mcp add save-for-later-local --url http://127.0.0.1:3190/mcp`, and set `http_headers_helper` in that host's `~/.codex/config.toml` to an absolute command for the local helper. Do not copy test credentials from this Mac.

## Questions to ask during testing

Use a new Codex task with this MCP server. Save returned IDs for follow-ups:

1. “List the tools on `save-for-later-local`. Is there a delete or unrestricted API tool?” Expect ten tools and no delete tool.
2. “Show my note lists, then save a note saying `MCP smoke test 2026-09-12` with tags `#Test` and `mcp` in Reading. Give me its ID.” Expect `list_note_lists`, followed by `create_note` with the Reading list ID and normalized tags.
3. “Search my notes for that text, then get the full note by ID.” Expect matching text, tags, and stable ID.
4. “Replace its annotation with `MCP smoke test updated` and its tags with `verified`; read it back.” Expect the update to persist.
5. “Archive that note, check that ordinary search hides it, search with `archived: true`, then restore it.” Expect reversible archive.
6. “Save `https://example.com/` with tag `link-test`. Did extraction actually occur?” Expect a saved generic link with `extractionAvailable: false`.
7. “Delete that note using this MCP.” Expect the client to explain that no delete tool exists.

For images, ask: “Can you pass this attached image's bytes to `upload_note_image`, then create an image-only note and a text-plus-image note?” Chat attachments do not necessarily become MCP tool bytes automatically; verify both in the specific client before claiming support. The API integration test has verified bounded base64 upload and canonical image storage.

## Available behavior and current limits

The tools are `search_notes`, `get_note`, `get_raw_extractions`, `upload_note_image`, `create_note`, `create_note_from_link`, `update_note`, `set_note_archived`, and `retry_note_processing`. No delete or arbitrary API tool exists. `upload_note_image` accepts supported base64 images up to 1 MB and returns a `storagePath` for `create_note`; an authenticated `/v1/files` upload can supply a path too. Search defaults to 25 items, max 100 per page, exact tag matching is case-sensitive, and archived items are hidden unless requested. `create_note_from_link` now creates a pending `social` item for a supported platform URL, or a pending generic `link` otherwise. The API social worker uses the same capture adapters as the Expo app; the existing web worker handles generic links. Poll `get_note` for `complete`, `partial`, or `failed`, and use `retry_note_processing` when needed. Authenticated app clients can use `POST /v1/saved-items/from-link` with an `Idempotency-Key` for the same path. Test notes appear in the main mobile app only if you explicitly point it at port 3190 with this worktree's separate `API_TOKEN`.

## ChatGPT web developer mode

ChatGPT web does **not** read local Codex config or reach `127.0.0.1` on your Mac. This account currently offers **Create app** at [ChatGPT Plugins](https://chatgpt.com/plugins), with **Server URL** or **Tunnel** and **OAuth**, **No Auth**, or **Mixed**. Developer mode allows draft MCP testing; it is not server authentication. A prior no-auth MCP may have connected easily, but this one handles private notes and writes, so do not use **No Auth** on a publicly reachable URL.

For a public HTTPS connection, configure an established OAuth provider and set `MCP_OAUTH_ISSUER`, `MCP_OAUTH_RESOURCE`, `MCP_OAUTH_JWKS_URI`, and `MCP_OWNER_SUB` together. It must issue JWT access tokens with exact resource audience, expected subject, expiry, and `notes:read` / `notes:write` scopes, and support authorization-code + PKCE S256, discovery, and compatible client registration. The API publishes protected-resource metadata and verifies these claims, but this disposable stack has no provider configuration or HTTPS endpoint. Test wrong audience, expiry, subject, and scope before exposing it. Then enable **Settings → Security and login → Developer mode** if needed; at **ChatGPT Plugins → Create app**, name it `Save for Later Test`, choose **Server URL**, enter the verified HTTPS `/mcp`, choose **OAuth**, complete sign-in, review the tools and trust warning, and create the draft. Enable it in a new chat, use the questions above, and refresh the draft after tool changes. See OpenAI's [connection guide](https://developers.openai.com/plugins/deploy/connect-chatgpt) and [OAuth requirements](https://developers.openai.com/plugins/build/auth).

The alternative [Secure MCP Tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels) needs a Platform tunnel ID, runtime API key, and ChatGPT workspace association. Its Platform settings page currently asks for a separate sign-in in this browser, and neither `tunnel-client` nor a runtime key is installed/configured on this Mac. After provisioning, choose **Tunnel** rather than **Server URL** in the web Create app form. A remote app connected to the ChatGPT account may also be available in its desktop experience; this differs from the local Codex MCP entry.

Do not paste `MCP_DEV_TOKEN` into ChatGPT web or expose the local listener through Cloudflare without a tested remote identity path.

## Pause or clear it out after testing

These commands target only the disposable MCP setup. Export any notes you want first. To pause, stop the API terminal with Ctrl-C, run `docker stop save-for-later-mcp-postgres`, and optionally `codex mcp remove save-for-later-local` so Codex stops trying to connect. Restart the desktop app to refresh its list.

To **discard test data and remove the connection** after testing:

1. `codex mcp remove save-for-later-local`; restart desktop. If you later created a ChatGPT web draft, remove `Save for Later Test` separately in [ChatGPT Plugins](https://chatgpt.com/plugins).
2. If the API was launched in a terminal, Ctrl-C there. Otherwise, run `lsof -nP -iTCP:3190 -sTCP:LISTEN`, verify that the PID belongs to this worktree, then `kill <PID>`.
3. Run `docker stop save-for-later-mcp-postgres`, then `docker rm save-for-later-mcp-postgres` and `docker volume rm save-for-later-mcp-postgres-data`. Removing the volume irreversibly deletes this test database.
4. From this worktree, run `rm -f api/.env` and `rm -rf api/media` to remove credentials and test uploads. Revoke any OAuth client/tokens and remove any tunnel/HTTPS route if you provisioned one.
5. After stopping the test API and removing the local MCP entry, run `git worktree remove ../2026-mobile-application-mcp` from the main checkout, then `git branch -d codex/mcp-server`. The branch is merged; keep the worktree until you are done testing because the current Codex helper and running API use it.
