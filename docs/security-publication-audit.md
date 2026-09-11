# Repository publication security audit

Audited: 2026-09-11

## Release decision

Do not publish the existing Git history yet. The current tracked tree contains no confirmed live credential, but reachable history contains an old provider-shaped API token in `mobile/.env.example`. Rotate or revoke that Groq credential and remove it from history before creating or pushing a public repository.

No Git remote is currently configured, so this checkout does not appear to have been pushed from its present configuration.

## Findings

### High: credential in reachable Git history

- A Groq-style token was committed in an older version of `mobile/.env.example`.
- The affected commits are reachable from `main` and the capture feature branches.
- The historical value does not match the Groq value currently stored in `mobile/.env.local`.
- Treat the historical value as compromised anyway. Repository privacy does not make a committed credential safe.

Required before public release:

1. Revoke or rotate the historical key in Groq.
2. Rewrite all local branches to remove the historical value, or publish a new repository from a clean snapshot that excludes the old `.git` history.
3. Run a dedicated history scanner such as Gitleaks against the final repository.

### Medium: transcription endpoint can be abused by authenticated users

The Edge Function validates a Supabase session and limits each upload to 25 MB. Anonymous sign-up means any caller who can create a session can consume the Groq-backed transcription endpoint repeatedly. Add per-user quotas or rate limiting before exposing this backend beyond personal use.

### Medium: dependency advisory

The production dependency audit reports 11 moderate findings stemming from `uuid` through Expo tooling. The automatic forced fix proposes a breaking Expo downgrade, so it was not applied. Reassess after the Expo dependency chain publishes a compatible fix.

### Low: local secret placement

`mobile/.env.local` contains a Groq key even though the mobile client should only need the public Supabase URL and publishable key. It is ignored and is not bundled through the `EXPO_PUBLIC_` convention, but keeping server credentials beside client configuration increases accidental exposure risk. Keep `GROQ_API_KEY` only in `supabase/.env.local` and the deployed Supabase secret store.

## Protections added

- Expanded the root `.gitignore` for environment files, signing keys, mobile credentials, local databases, generated native projects, Supabase state, and build output.
- Kept `.env.example` templates publishable.
- Replaced tracked absolute home-directory paths with portable project references.
- Confirmed local environment files, native build output, dependencies, and Supabase temporary state are ignored.
- Confirmed row-level security restricts saved-item reads and writes to `auth.uid()`.
- Confirmed the transcription function validates the bearer token and enforces method, file type, and upload-size checks.

## Final pre-publication check

- Rotate the historical Groq key.
- Remove the secret-bearing object from every published ref, or initialize a clean public repository from the sanitized working tree.
- Remove `GROQ_API_KEY` from `mobile/.env.local` after confirming it is present in `supabase/.env.local`.
- Run Gitleaks against the final history.
- Verify GitHub visibility immediately after repository creation.
- Enable GitHub secret scanning and push protection when the repository settings support them.

The lint and formatting checks pass. The existing unrelated `mobile/App.js` modification was preserved.
