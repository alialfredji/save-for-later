# Note search plan

## Decision

Add a small, local-first search mode to the home screen. It should search the items already loaded into the mobile app, combine with the existing list, tag, and platform filters, and render results with the existing note preview rows.

This first version does not need a database migration, a full-text search engine, ranking, highlighting, search history, suggestions, or a new results screen.

## Why this fits the application

- The home screen already loads every saved item from the API in pages of 100 and stores the local-first state in AsyncStorage.
- The current home filters are applied locally in `HomeScreen`, so search can join the same predicate without changing the application's data flow.
- The API already accepts a `query` parameter, but currently matches only `annotation` and `payload.content.text`. The mobile app does not use this parameter today.
- Search results can reuse the current `NotePreview` presentation and the existing open-detail action.
- The visual language is quiet and native: filter chips on the left, one settings icon on the right, plain list rows, light and dark themes, and Ionicons throughout.

## Searchable data

The canonical item has these useful human-readable fields:

| Field | Meaning | MVP |
| --- | --- | --- |
| `annotation` | The user's own note or annotation | Yes |
| `payload.content.title` | Captured post or article title | Yes |
| `payload.content.text` | Captured post, article, or note body | Yes |
| `payload.content.description` | Captured link description | Yes |
| `payload.author.name` | Author display name | Yes |
| `payload.author.handle` | Social handle | Yes |
| `payload.content.siteName` | Source or publication name | Yes |
| `tags` | User tags | No, already covered by the Tags filter |
| `payload.transcript.text` | Combined video transcript | Later |
| `payload.transcript.items[].text` | Per-video transcript text | Later |
| `payload.media[].transcript.text` | Media-level transcript text | Later, if still used by captures |
| `payload.comments.items[].text` | Captured comments | No |
| `payload.articles[]` | Embedded article content | No |

### Transcript decision

Do not include transcripts in the first release. They can be large, they may dominate otherwise useful matches, and transcript storage has more than one shape. First validate that searching the user's annotation and the captured primary content solves the common "find that note" problem.

If users often remember spoken words rather than the post text, add transcript text as one explicit follow-up. It can still be a plain substring match at the current scale. No full-text index is needed until measured data shows a real performance problem.

## Interaction

### Entry point

Add an Ionicons `search-outline` button immediately to the left of the existing `settings-outline` button in the home header. Use the same size, hit target, pressed state, color tokens, and haptic behavior as settings.

Accessibility labels:

- Search button: `Search notes`
- Clear button: `Clear search`
- Close button: `Close search`
- Input: `Search notes`

### Search mode

Tapping search replaces the horizontal filter row with a native `TextInput` in the same header area:

- Focus the input and open the keyboard immediately.
- Show a search icon inside the leading edge of the input.
- Show a clear icon only when text is present.
- Show a compact `Cancel` action on the right.
- Keep list rows in place below the header to avoid a modal or navigation transition.
- Cancel clears the query, dismisses the keyboard, and restores the filter chips plus search and settings actions.

The existing list, tag, and platform selections remain active while search mode is open. The result set is their intersection with the query. Returning from a note detail keeps the current query for that home-screen session.

### Matching behavior

- Trim leading and trailing whitespace.
- Match case-insensitively.
- Treat the query as one literal substring, not a regular expression.
- Normalize ordinary whitespace so a line break in captured content does not prevent a match.
- Start filtering after the first non-whitespace character.
- Do not rank or reorder results. Preserve the current newest-first order.
- Do not highlight matches in version 1.

### States

- Empty query: show the same items the current filters would show.
- No matches: show `No notes found` and `Try another word or clear a filter.`
- Loading: retain the existing initial loading treatment.
- Sync error with cached items: search the cached items and retain the existing error treatment.
- Newly added or edited item: it should immediately enter or leave the results based on the active query.

## Implementation shape

### Pure search helper

Create `mobile/lib/note-search.mjs` with two small exports:

- `noteSearchText(item)`: returns one normalized lowercase string built from the approved fields.
- `matchesNoteQuery(item, query)`: trims and normalizes the query, then performs a literal substring check.

Keeping field selection in one pure helper prevents search knowledge from spreading through `App.js` and makes transcript support a one-line field addition later.

Be defensive about missing or non-string payload fields. Do not stringify the entire payload because that would match IDs, URLs, processing metadata, and other implementation details the user never sees.

### Home screen state

In `HomeScreen`:

- Add `searchOpen` and `searchQuery` local state.
- Build the existing list, platform, and tag predicate first.
- Apply `matchesNoteQuery` in the same `visibleItems` filter.
- Add a derived `hasActiveSearch` value for the empty state and header controls.
- Clear search only when the user explicitly cancels it. The existing Clear filters action should continue to clear only list, tag, and platform filters.

This can remain an ordinary array filter. The app already keeps all synced items in memory, and adding memoization or a debounce without a measured need would add complexity without changing the architecture.

### API

Do not change `getSavedItems()` in version 1. It currently fetches all pages and supports the local-first cache, so calling the server on every query would make search slower, network-dependent, and inconsistent with the current filter behavior.

Keep the existing API `query` support unchanged for MCP and other clients. If the item count eventually makes load-all-items impractical, move all home filters and search to a paginated server query together. Do not introduce that partial migration as part of this feature.

## Files expected to change

- `mobile/App.js`: home header search mode, state, filtering, and no-results copy.
- `mobile/lib/note-search.mjs`: pure searchable-text and matching helpers.
- `mobile/lib/note-search.test.mjs`: focused unit tests.

No database, API, navigation, or dependency changes are expected for the first release.

## Tests

Unit tests for the helper should cover:

- Personal note annotation match.
- Captured title, body, and description matches.
- Author name, handle, and site name matches.
- Case-insensitive matching.
- Whitespace normalization across line breaks.
- Missing and malformed optional fields.
- A tag-only term does not match through text search.
- Transcript-only and comment-only terms do not match in version 1.
- Empty and whitespace-only queries match the current filtered collection.
- Regex characters such as `[`, `*`, and `.` are treated literally and never throw.

Manual checks on iOS and web:

- Search and settings actions fit the header without crowding.
- The input focuses when opened and the keyboard dismisses on cancel.
- Search composes with Inbox/All items, Tags, and Platform filters.
- Opening a result and returning preserves the query.
- Adding or editing a note updates active results.
- No-results, loading, cached-error, light theme, and dark theme states are readable.
- VoiceOver announces the button, input, clear, cancel, and result rows correctly.

## Acceptance criteria

1. A search icon appears directly left of Settings on the home screen.
2. One tap opens and focuses an inline search input.
3. The user can find a note by their annotation or the primary captured title/body text.
4. Author, handle, description, and site name are also searchable because they are visible identifying context.
5. Results retain the existing newest-first order and existing note row design.
6. Search combines with active list, tag, and platform filters.
7. Opening a result uses the existing note detail screen.
8. Cancel returns the exact existing home header and clears the query.
9. Transcript and comments are not searched in version 1.
10. No new package, database migration, or server request per keystroke is introduced.

## Follow-up trigger

Only expand this after real usage identifies a limitation:

- Add transcript matching when users frequently remember spoken phrases.
- Add token-based AND matching when literal phrases feel too strict.
- Add a server-backed paginated search only when item volume makes the existing load-all-items approach slow or memory-heavy.
- Add full-text indexing only after server search is required and `ILIKE` performance is measured as insufficient.
