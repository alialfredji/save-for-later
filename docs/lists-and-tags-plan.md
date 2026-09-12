# Lists and tags: implemented shape

The home screen opens **Inbox**. Each saved item belongs to exactly one list, and may have any number of tags. List, tag, and platform filters combine with **AND**; selecting multiple tags uses **OR**. “All items” is an explicit list-filter choice, not the default.

## Data

```text
lists                 id, name, system_key nullable, created_at
saved_items           existing columns + list_id NOT NULL -> lists.id
tags                  id, name, normalized_name UNIQUE
saved_item_tags       saved_item_id -> saved_items.id, tag_id -> tags.id,
                      PRIMARY KEY (saved_item_id, tag_id)
```

Seed four protected lists: **Inbox**, **Reading**, **Saved**, **Archived**. A single `list_id` on `saved_items` is enough; a `list_items` join table would permit multiple lists per item, which is not wanted. The database defaults new items to Inbox, including captures made outside the app. Use a foreign key and prevent deleting a list while items still point to it.

Tag names are trimmed, case-insensitively unique, and shown with their original display casing. Creating a tag means attaching it to an item in the same transaction; there is no separate empty-tag creation flow. Tag counts come from the join table rather than a stored counter. Unused tag rows remain in the database but are excluded from suggestions. Duplicate names in the current `tags text[]` are merged during backfill.

**Archived** is a list, not a second status. Existing rows with `archived_at` migrate to Archived and other rows to Inbox. Database triggers keep `archived_at` and the existing `tags text[]` in sync with the new relations so the running main-branch API remains compatible. The old fields can be removed after all clients migrate. Moving an archived item to another list unarchives it by definition.

Deleting a custom list moves its items to Inbox in one transaction, then deletes the list. The four system lists cannot be renamed or deleted. An item can never have “no list”; removing a list assignment means moving it to Inbox.

## Small API surface

| Call | Purpose |
| --- | --- |
| `GET /v1/lists` | Names, IDs, system keys, item counts |
| `POST /v1/lists` | Create a custom list |
| `DELETE /v1/lists/:id` | Rehome items to Inbox and delete a custom list |
| `GET /v1/tags?query=...` | Existing used tags and note counts for autocomplete |
| `GET /v1/platforms` | Distinct platforms present in saved items for the filter |
| `GET /v1/saved-items?listId=...&tagIds=1,2&platform=...&limit=25&cursor=...` | Paginated items; tag IDs match with OR |
| `POST /v1/saved-items` / `PATCH /v1/saved-items/:id` | Accept `listId` and the existing tag-name array; database trigger maintains tag links |

The mobile sync fetches all items in API cursor pages of 100, including Archived, then filters the local cache instantly on home. This preserves offline access and avoids changing the existing local-first queue. `listId` travels through cached items and queued writes. The API also supports server-side `listId`, `tagIds` (OR), and `platform` filters for later use. Server-side page-at-scroll pagination is a future optimization if the collection grows substantially.

## Home screen and create flow

Use **one compact top row**: List, Tags, and Platform dropdowns, then Settings and Create. Remove the “Saved” heading and the repeated list heading below the filters. The list defaults to Inbox; Tags is a multi-select with **match any** behavior. A custom list name truncates inside its dropdown rather than pushing the two actions off-screen.

Each item preview has a consistent scan order: **source identity → one-line title → up to two lines of body → date/tags**. Source identity is a small neutral mark plus an explicit name: “Personal note,” “Web link · domain,” or a platform such as Substack, Reddit, Threads, LinkedIn, Instagram, or YouTube, followed by an author name when known. Derive this from existing `itemType`, normalized `platform`, `payload.author`, and link metadata; no new title or source table is needed. Unknown platform values still show a readable label and generic mark. Use the first line of a personal note as its title, a link's captured title/description, and a social post's supplied title or first meaningful line. Never repeat identical text as both title and excerpt. Use the **saved date** (`createdAt`) on home cards; the post's publication date belongs in the item view. Tapping the card opens the item. The source label is identification, while “Open original” stays in the item view.

Show up to two tag labels and `+N` for the rest, all on one row. Long tag labels ellipsize. In **All items**, show the item's list beside its date; a selected list already appears in the filter, so repeating it on every card adds noise. Hide successful processing status and sync decoration on the home card; surface pending/failed states only when useful. Omit preview thumbnails in this compact layout so titles have enough width. The full media remains in the item view.

Keep the current create editor's Cancel/Save header, tag strip, text area, and Tab/image/microphone keyboard toolbar. Add the selected list as a small **Inbox ▾** chip at the start of the tag strip; tapping it opens the same list chooser as the main filter. This keeps the keyboard toolbar available for editing actions. The initial choice is Inbox, and a new list can be created from that chooser before saving.

The separate note-detail redesign owns the item screen. This branch supplies `listId`, tag autocomplete, and a list-picker component for later integration into its **My notes** area (or the plain-note view). Item movement is available from each home card's overflow button without changing the detail screen. “Archive” is a move to Archived, and moving out of Archived makes the item active again.

## Verification

API integration tests cover list creation/deletion, default membership, moves, tag counts, OR filtering, protected lists, and backfilling an archived tagged item. Mobile tests cover legacy cache defaults and `listId` publishing. Web and iOS should be exercised against the branch API and existing Docker PostgreSQL instance.

The prototype in [collections.html](./mockups/collections.html) is only a browser-local interaction mock; it does not touch the database or API.
