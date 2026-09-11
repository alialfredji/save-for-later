
https://groq.com/

supabase prod project: https://supabase.com/dashboard/project/mnhjgdlkyngkwdhlqact



my device id 00008150-001114AE11EB401C

npx expo run:ios --device 00008150-001114AE11EB401C

npm run supabase:start
npx supabase migration up
cd mobile
npx expo run:ios --device 00008150-001114AE11EB401C

npx supabase functions serve transcribe-audio \
    --env-file supabase/.env.local


Want to create MCP server to fetch notes
Want to create chrome extension to save items I find online. 
Allow to add image to note?

How do I sync with supabase now? So I use the data existing there.

Make sure to do a final security audit before we do anything.

````
  I want to add complete capture support for LinkedIn, following the same architecture and behavior as the
  existing YouTube integration.

  Before changing anything:

  1. Read AGENTS.md and any nested instructions.
  2. Read:
     - docs/share-inbox-complete-capture-guide.md
     - docs/links.md
  3. Study the existing YouTube implementation as the reference:
     - mobile/lib/capture/youtube/
     - mobile/lib/capture/pipeline.mjs
     - mobile/lib/share-capture.js
     - mobile/lib/local-first.js
     - mobile/App.js
  4. Review commits:
     - 66d8deb — Add modular YouTube capture enrichment
     - e2058c4 — Fix live share updates and sync recovery

  Build equivalent support for LinkedIn.

  Requirements:

  - Keep everything specific to LinkedIn isolated in:
    mobile/lib/capture/LinkedIn/
  - Reuse the generic capture pipeline, persistence, sync queue, and UI where appropriate.
  - Support every relevant LinkedIn URL type.
  - Normalize URLs and remove tracking parameters where safe.
  - Capture as much useful context as publicly available:
    title, author/account, text or caption, media, thumbnails, statistics,
    timestamps, transcript/subtitles where applicable, linked content,
    canonical URL, identifiers, and raw/debuggable source data.
  - Do not expose credentials or depend on private authenticated data unless
    you explain why it is required.
  - Save the item immediately before enrichment starts.
  - The item must appear instantly for both:
    1. Add new → Add a link → Save
    2. Sharing directly from the LinkedIn app into our iOS app
  - Show understandable, separate states for:
    - content enrichment: pending/running/complete/failed
    - cloud sync: syncing/synced/failed
  - The user must never need to refresh, close, or reopen the app for a shared
    item to appear.
  - Preserve the “All captured context” inspection view. Do not focus on making
    it beautiful yet; expose enough information for us to study the extracted
    data and later decide how a LinkedIn note should be structured.
  - Ensure repeated shares work during the same app session.
  - Ensure stale or interrupted sync actions cannot permanently block later items.
  - Add deterministic unit tests and a live-link test script when practical.
  - Test all links in docs/links.md that belong to LinkedIn.
  - Run tests, lint, formatting, and Metro bundle verification.
  - Use the connected iPhone for end-to-end testing. The app is served through
    Metro on port 8081. If no connected device, use The iOS simulator is also available if useful.
  - Do not modify or commit unrelated working-tree changes.
  - Commit the completed implementation with a clear commit message.

  Work autonomously through implementation and verification. At the end, report:

  - supported URL/content types
  - captured fields
  - files changed
  - automated-test results
  - physical-device test results
  - known platform limitations
  - commit hash

  For best results, also add several real examples to docs/links.md: a normal post, video, image carousel, short-
  form video, profile/share redirect, and any unusual content type specific to that platform.
```