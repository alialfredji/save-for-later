# Personal MCP server plan

Status: local MCP slice merged into `main`, 2026-09-12. See [the local runbook](./mcp-local-runbook.md) for verified behavior and remaining remote/link work. The phases below remain the target plan, not a claim that all acceptance checks have passed.

## Decision

Mount a Streamable HTTP MCP endpoint at `/mcp` in the existing Fastify API process. Keep the API as the only owner of PostgreSQL, media, capture jobs, validation, and authorization. MCP handlers should call the same small application functions as `/v1` routes; they should not issue HTTP requests back into the API or implement their own SQL. This keeps one deployment and one behavior for mobile, MCP, and later clients.

The domain calls them **saved items** (`note`, `link`, or `social`); use “note” in tool descriptions where that is natural. **Never advertise or implement a delete tool.** The API's existing `DELETE /v1/saved-items/:id` stays a mobile/API capability and is deliberately excluded from MCP, even though other suitable API actions should be reachable through MCP. Do not add a generic SQL or unrestricted API-request tool.

## What exists now

- `api/src/routes/saved-items.ts` supports unbounded list, create, patch, raw-extraction list, retry, and delete. Create requires an `Idempotency-Key`. There is no `GET /v1/saved-items/:id`, filtered/paginated list, or archive field.
- `api/src/contracts/saved-item.ts` validates the canonical `note | link | social` item and `schemaVersion: 1` payload. `api/migrations/002_raw_extractions.sql` stores per-item raw capture data. The raw endpoint returns extraction JSON, but there is no raw-data endpoint for an individual capture ID.
- The mobile editor in `mobile/App.js` already supports text, uploaded images, and text plus images through `POST /v1/files` and saved-item creation. Creation-time tags are being added in a separate session; the current uncommitted editor changes pass tags through `createSavedPayload`, but that work is not yet a verified baseline. Recheck its final behavior before implementing MCP tag normalization. The social URL adapters and raw extraction live in `mobile/lib/capture/`; the API does not currently process an arbitrary submitted URL. Generic-web-link extraction is planned in `docs/generic-link-capture-plan.md`, not implemented.
- The API uses one bearer `API_TOKEN` for `/v1`. That token is appropriate for the present personal API, but remote ChatGPT/Claude account linking needs its own MCP authentication design.

## Tool surface

Use a small set of task-level tools, with explicit JSON schemas and bounded outputs. Return stable IDs, status, and concise summaries from writes; allow the client to call a read tool for full detail. Mark read tools as read-only and write tools as state-changing in MCP metadata.

| Tool | Inputs and behavior | Backend work |
| --- | --- | --- |
| `search_notes` | Optional `query`, `id`, `tag`, `tags`, `platform`, `itemType`, `processStatus`, `archived`, `sourceUrl`, date range; `limit` (default 25, max 100) and opaque cursor. Filters combine with AND. Exact ID returns at most one. Text query searches annotation and normalized content, not raw provider JSON. | Add a parameterized, paginated search service and `/v1/saved-items` query support. Add indexes only after inspecting query plans/data size. |
| `get_note` | Stable saved-item ID; return the complete canonical item including `payload`, tags, archive state, and timestamps. | Add shared get-by-ID service and `GET /v1/saved-items/:id`. |
| `get_raw_extractions` | Saved-item ID, optional `captureId`; return stored source data and provenance, with explicit result-size cap/truncation metadata. | Reuse existing raw-extraction route/service; optionally add capture-ID selection. Never include credentials or private headers. |
| `create_note` | Optional text, optional uploaded-image references, optional tags; require text or at least one image. Save as `note`, with user text in `annotation` and images in canonical `payload.media`. Covers text-only, image-only, and combined notes in one tool. | Reuse the mobile editor's existing upload-then-create shape through a shared create service. Generate a per-call idempotency key and preserve it for retries. |
| `create_note_from_link` | Required HTTPS URL, optional annotation/tags. Classify as supported `social` or generic `link`, save immediately, then process asynchronously. Return ID and `processStatus`; failure to extract must not lose the URL. | Move/reuse platform identification and extraction behind the API; implement generic-link capture separately per its existing plan. Do not claim full extraction works before those parts ship. |
| `update_note` | ID and only user-editable fields: `annotation` and/or full `tags` replacement. Return updated item. Empty patch is rejected. | Use shared validated update service; do not expose platform, raw payload, or processing fields as arbitrary model edits. |
| `set_note_archived` | ID and boolean `archived`; idempotent, reversible, returns updated item. Search excludes archived by default unless requested. | Add `archived_at` nullable column, API patch/read support, and an index only if needed. Archive is not a process status. |
| `retry_note_processing` | ID; only for `partial`/`failed` items, matching existing API transition. | Reuse the existing retry operation after moving it to the shared service. |

“Fetch all” is repeated `search_notes` calls until the cursor is empty; do not return the entire database in one MCP response. The same query service should support mobile/API consumers. Both `create_note` and `create_note_from_link` accept tags at creation; `update_note` replaces them later. Match the final mobile tag rules, including trimming, leading `#` handling, whitespace, and case-insensitive duplicate detection if those rules remain after the separate session lands. Prefer exact tag match at first and document its case behavior. Use structured `NOT_FOUND`, `VALIDATION_ERROR`, `CONFLICT`, and `PROCESSING_FAILED` results so a model can recover without parsing prose.

For API coverage, treat `/v1/files` upload as the image-input step below and authenticated file read as media access from `get_note`/a bounded `get_note_media` resource. Route the current `/v1/public-fetch` capability through `create_note_from_link`'s guarded capture path, without exposing an arbitrary fetch tool. Expose `/v1/transcriptions` as `transcribe_audio` only after testing whether the target MCP client can send bounded audio bytes or a server-issued upload reference. `/health` is operational, not a note tool. Keep a route-to-tool checklist when API routes change; the one permanent exception is `DELETE /v1/saved-items/:id`. This preserves the requested API reach without adding a dangerous arbitrary-request tool.

## Image input

Image creation is part of the `create_note` design from the start. The existing `/v1/files` endpoint accepts one image per upload and returns a `storagePath`; the mobile editor then creates the note with `payload.media`. Reuse that storage and canonical media shape. The MCP input should accept references returned by an authenticated upload, not arbitrary server paths. Validate each reference against an existing stored image, accepted type, size/count limits, and the caller's ownership once per-user auth exists. Keep upload-then-create idempotent. Add cleanup for unreferenced uploads if testing shows they accumulate.

Test how Codex, ChatGPT, Claude Code, and Claude pass an attached image to an MCP tool; do not assume a chat attachment automatically becomes image bytes or a file argument. If a client can pass bounded base64 image data, add a small `upload_note_image` tool that calls the existing image storage function and returns a reference for `create_note`. If it can only provide a public image URL, use the guarded public-URL fetch rules in `docs/generic-link-capture-plan.md` to prevent SSRF. If neither works, document the authenticated `/v1/files` upload step for that client. Advertise the image path only after an image-only and text-plus-image round trip is verified in that client.

## Implementation order

1. **Shared API operations.** After the separate tag-creation work lands, reconcile its final rules and tests with the API contract. Extract the current route SQL into a small saved-item service. Add single-item read and paginated filters. Keep legacy unfiltered API behavior only if the mobile client needs it during migration; move it to pagination afterward. Make `create_note` use the same canonical text/media/tags shape as the mobile editor, not a second note schema. Add focused service/route tests for filters, cursor stability, auth, idempotency, image references, creation-time tags, and raw extraction ownership.
2. **Local MCP slice.** Add the official TypeScript MCP SDK to the API and mount `/mcp` with Streamable HTTP. Expose `search_notes`, `get_note`, `get_raw_extractions`, `create_note`, and `update_note` first. Make text-only notes work immediately and finish the image-input path in the same initial MCP milestone after checking client attachment behavior. Reuse API validation and errors, enforce output limits, and close MCP sessions on shutdown. Test tool discovery and calls with MCP Inspector, Codex, and Claude Code against a local database.
3. **Links.** Reuse the mobile adapter logic where it is runtime-independent; move platform routing and enrichment into the backend without duplicating per-platform rules. Save synchronously, process asynchronously using the existing process/job conventions, and retain raw extractions. For unsupported domains, create a generic `link` immediately; only promise preview/body extraction after the generic-link plan is implemented. Add `create_note_from_link` and processing retry when end-to-end tests pass.
4. **Archive.** Add the small `archived_at` migration and API/service support, then `set_note_archived`.
5. **Remote client test on the laptop.** Add an OAuth 2.1-compatible authorization server/identity provider and verify access tokens at `/mcp` (issuer, audience/resource, expiry, scope, and caller ownership). Prefer an established provider over writing an OAuth server in this repo. A single-user account can map to the existing personal data set; future multi-user use requires owner IDs and row-level authorization first. Test ChatGPT web and Claude's remote connector through the existing local Cloudflare Tunnel for a bounded session. Do not put `API_TOKEN` in ChatGPT/Claude configuration or disable auth to make the endpoint connect.
6. **The server rollout.** After the API itself is deployed, follow the MCP section of `docs/server-backend-deployment-plan.md`. Keep one API container and use the same HTTPS host for `/mcp`. Repeat remote client and API/mobile regression checks on the deployed endpoint.

The MCP endpoint should not inherit `/v1`'s single-token hook unchanged. Local clients may initially use a separate development bearer credential with `/mcp`, restricted to loopback. The remote endpoint must require OAuth, with a read/write scope split if supported. Publish OAuth protected-resource metadata and authorization discovery. Rate-limit and log tool name, caller ID, duration, and result code, but never note bodies, raw extractions, image bytes, tokens, or signed URLs. Treat all link/post content returned to models as untrusted data.

## Connection runbook to complete alongside implementation

The commands below are target examples; execute them only after `/mcp` and authentication have been implemented and the endpoint passes Inspector tests. Never commit a real bearer token.

### Local development

1. Start PostgreSQL, migrations, and the API as described in `README.md`; confirm `http://127.0.0.1:3000/health`.
2. Use MCP Inspector to connect to `http://127.0.0.1:3000/mcp` with the development credential. Verify the tool list and one read/write round trip in a disposable database.
3. Codex CLI: `codex mcp add save-for-later --url http://127.0.0.1:3000/mcp`; configure a bearer token through `bearer_token_env_var` in `~/.codex/config.toml`, then verify with `codex mcp list` or `/mcp`. ChatGPT desktop/Codex local UI can add the same Streamable HTTP URL in **Settings → MCP servers**, then restart.
4. Claude Code: `claude mcp add --transport http save-for-later http://127.0.0.1:3000/mcp`; configure an auth header through local secret-backed configuration, then check `claude mcp get save-for-later` or `/mcp`. Claude Desktop local MCP uses its separate local-server configuration if desired.
5. For ChatGPT web and claude.ai testing, use Ali's existing local Cloudflare Tunnel after `/mcp` has working remote authentication. Run the `cloudflare-tunnel` skill controller's `inspect` and `validate`, then `start --port 3000 --duration 1h` if port 3000 is the API origin and the route is clear. Its usual URL is `https://tunnel-<port>.example.com/mcp`, but use only the verified URL returned by the controller. Check the public health result and an authenticated MCP round trip; a running connector alone does not prove the endpoint works. Stop the owned connector when testing ends. Never overwrite a conflicting route. Cloudflare Tunnel supplies reachability, not MCP authorization; an interactive Cloudflare Access page may prevent these clients' OAuth flow. Claude's remote connector must reach the tunnel from Anthropic's cloud.

### After the server deployment: private client connections

The server API/container and proposed `https://save-for-later-api.zayl.dev/mcp` URL are **not deployed yet**. The deployment sequence, route, OAuth, proxy, and verification work belongs in `docs/server-backend-deployment-plan.md`; verify the actual hostname before adding it to a client.

1. In ChatGPT web, enable **Settings → Security and login → Developer mode** if available, then add a private connection at **ChatGPT Plugins** using the verified `/mcp` URL, complete OAuth, review discovered tools, and test in a new chat. Refresh the connection after tool metadata changes. Store publication is not required. Availability depends on account/workspace policy.
2. In Claude/claude.ai, go to **Customize → Connectors → Add custom connector**, enter the verified `/mcp` URL, connect via OAuth, enable it for a conversation, and test. Team/Enterprise owners may need to add it in organization settings first. Claude's cloud must be able to reach the endpoint.
3. Codex and Claude Code can use the same remote URL with OAuth; use `codex mcp login save-for-later` or the client's connect flow after registering the server. Keep localhost, temporary tunnel, and the server production configurations distinct.

## Acceptance checks

- Text-only, image-only, and text-plus-image notes created through MCP appear in the mobile app with the same canonical shape as mobile-created items. Each can receive tags at creation. A supported social URL also appears; an unsupported URL is still saved as a generic link when extraction fails.
- Searches by ID, exact tag, platform, text, date, and archive state paginate deterministically; raw extraction for one item returns only that item's stored data. A missing ID is a clear error.
- Tags, annotation, and archive can be updated and re-read. Retry follows the API's current state transition. There is no MCP delete tool or generic escape hatch to invoke delete.
- The actual image-upload path works in each client for which image creation is advertised, and files remain readable through the authenticated API. The local Cloudflare Tunnel connection works in both ChatGPT web and Claude's remote connector before the server deployment is attempted.
- Unauthenticated, wrong-audience, expired, and insufficient-scope remote requests fail; the endpoint works in Codex, ChatGPT, Claude Code, and Claude's remote connector under the connection modes documented above.

## Current documentation sources

- [OpenAI MCP configuration for Codex and ChatGPT desktop](https://learn.chatgpt.com/docs/extend/mcp?surface=cli)
- [OpenAI developer-mode MCP connection and test flow](https://developers.openai.com/plugins/deploy/connect-chatgpt)
- [OpenAI MCP OAuth guidance](https://developers.openai.com/plugins/build/auth)
- [Claude Code MCP connections](https://code.claude.com/docs/en/mcp)
- [Claude remote custom connector setup and network requirements](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)
