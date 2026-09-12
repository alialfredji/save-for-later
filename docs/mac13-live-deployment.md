# Later. on mac13

Deployed 2026-09-12 from `codex/mac13-deploy`. The mac13 platform root is `/Users/admin/dev/personal-server`; the app checkout is `apps/save-for-later`. Keep secrets in `secrets/apps`, never in Git or an Expo public variable.

## Live services

| Purpose | Address | State |
| --- | --- | --- |
| Web app | https://later.alfredji.com | Published static Expo web export |
| REST API and MCP | https://later-api.alfredji.com | Docker service `ps-save-for-later-api`; MCP at `/mcp` |
| OAuth sign-in | https://later-auth.alfredji.com | Keycloak service `ps-later-auth`, realm `later` |
| PostgreSQL | Internal Docker network only | Fresh `save_for_later` and `later_auth` databases on PostgreSQL 17 |

The application database has migrations `001_initial.sql`, `002_raw_extractions.sql`, `010_mcp_archive.sql`, and `011_lists_and_tags.sql`. The API, Keycloak, Caddy, cloudflared, and PostgreSQL containers have restart policies. API and auth have container health checks. The API token, Groq key, database passwords, and Keycloak bootstrap password remain server-side.

## App and API credentials

The REST API uses a separate long random bearer token. On your Mac, copy it to the clipboard without printing it in a chat or terminal transcript:

```sh
rtk ssh mac13 "sed -n 's/^API_TOKEN=//p' /Users/admin/dev/personal-server/secrets/apps/save_for_later.env" | rtk pbcopy
```

Open https://later.alfredji.com, set **API URL** to `https://later-api.alfredji.com`, paste the token into **Access token**, and save. The web version keeps the token only in memory, so re-enter it after a reload or new session. The native iPhone version stores it in iOS Secure Store.

The MCP uses OAuth instead of that API token. The Keycloak account name is `ali`. Copy its initial password with:

```sh
rtk ssh mac13 'cat /Users/admin/dev/personal-server/secrets/apps/later_owner_password' | rtk pbcopy
```

Use it in the browser sign-in page at `later-auth.alfredji.com`. The owner identity is bound to the MCP API; other Keycloak users are rejected. Requested permissions are `notes:read`, `notes:write`, and `offline_access`. Do not paste the Keycloak password into a chat or Codex prompt.

## Codex terminal and ChatGPT/Codex desktop

The `later` MCP entry is already installed globally on this Mac at `https://later-api.alfredji.com/mcp`, and Codex CLI has completed OAuth sign-in. A real Codex call to `search_notes` succeeded. Verify with `rtk codex mcp list`; in the terminal UI, use `/mcp`.

The ChatGPT/Codex desktop app and Codex CLI share the same `~/.codex/config.toml` on this host. Restart the desktop app to load the new entry, then check **Settings → MCP servers** or type `/mcp` in the composer. If it asks to authenticate, use the Keycloak `ali` account. If the CLI token needs renewal, use the explicit scopes because Keycloak advertises unrelated built-in scopes in discovery:

```sh
rtk codex mcp login later --oauth-client-registration dcr --scopes notes:read,notes:write,offline_access
```

On another Mac, first run `rtk codex mcp add later --url https://later-api.alfredji.com/mcp`, then run the login command above. The `add` command may report a registration error before the explicit-scope login; it still saves the server entry.

## ChatGPT web developer mode

ChatGPT web does not read the local Codex MCP configuration. Developer mode was already enabled in the user's Pro account under **Settings → Security and login → Developer mode**. In ChatGPT web, open **Plugins → Create app**. Name it **Later.**, choose **Server URL** and **OAuth**, and enter `https://later-api.alfredji.com/mcp`. Under **Advanced OAuth settings**, keep **Dynamic Client Registration (DCR)** and the discovered endpoints, select `notes:read` as the default scope, deselect `notes:write`, enter `offline_access` as a base scope, and disable optional OIDC userinfo. Create the app, sign in to Keycloak as `ali`, grant the requested scopes, and test a read tool such as `search_notes` in a new chat. On Pro, do not expect `create_note` or other write tools on ChatGPT web. A Business or Enterprise/Edu workspace is currently required for full read/write app support, and workspace administrators control publishing and access.

OpenAI currently documents full read/write custom MCP apps for Business and Enterprise/Edu workspaces; Pro developer mode supports a narrower read/fetch path. The ChatGPT web connection has not been tested in the user's account yet. Keycloak accepts public dynamic client registration for ChatGPT and Codex redirect hosts, grants consent, and issues correctly scoped tokens with the Later MCP audience. Keycloak does not implement OAuth Resource Indicators (RFC 8707), so it uses a fixed audience mapper rather than echoing the `resource` parameter; this is a compatibility limit if ChatGPT enforces the stricter flow.

Official setup: https://help.openai.com/en/articles/12584461-developer-mode-apps-and-full-mcp-connectors-in-chatgpt-beta and https://developers.openai.com/codex/mcp .

## iPhone

With a free Apple ID, an installed native development or ad hoc build expires after seven days. No Expo release command changes Apple's signing period. For a durable home-screen icon today, open `https://later.alfredji.com` in Safari on the iPhone, use **Share → Add to Home Screen**, then enter the API URL and token above. This is the web app; the web token must be pasted again when the page reloads.

For the native app, connect the iPhone to this Mac, trust the computer, and run from the release worktree at `/Users/alialfredji/dev/vibe-code/2026-mobile-application-deploy`:

```sh
rtk npm ci --prefix mobile
rtk env EXPO_PUBLIC_API_URL=https://later-api.alfredji.com npm --prefix mobile run ios:device -- --configuration Release
```

Select your **Personal Team** in Xcode signing if prompted. On the iPhone, enable Developer Mode if prompted, then trust the developer certificate under **Settings → General → VPN & Device Management**. Enter the production API token in the app's settings; the URL is prefilled by the build. Rebuild and reinstall before the seven-day signing period ends. A paid Apple Developer Program membership and App Store distribution are needed for a native install without that weekly renewal; TestFlight builds themselves expire after 90 days.

Official references: https://developer.apple.com/help/account/basics/about-your-developer-account/ , https://developer.apple.com/support/compare-memberships/ , https://docs.expo.dev/tutorial/eas/ios-production-build/ .

## Operations and recovery

Use `rtk python3 /Users/alialfredji/.agents/skills/mac13-personal-server/scripts/mac13ctl.py status --json` for Caddy/platform status and `rtk ssh mac13 '/usr/local/bin/docker ps'` for app containers. The app's Compose file is `apps/save-for-later/compose.yaml` on mac13; update it from a reviewed Git commit and run `/usr/local/bin/docker-compose -f ... up -d --build` on mac13. The static web export is published separately through `mac13ctl publish-site`.

The first local backup snapshot is in `/Users/admin/dev/personal-server/backups/postgres/20260912T212441Z/`. Both app-specific dumps (`save_for_later.dump`, `later_auth.dump`) were restored into disposable PostgreSQL databases successfully. The media directory was empty at deployment. Backups on the same Mac are not disaster recovery; arrange an encrypted off-machine copy of database dumps, media, and the server-side secrets, then test a restore on another machine. Do not publish the repository history until the credential-history audit in `docs/security-publication-audit.md` is resolved.
