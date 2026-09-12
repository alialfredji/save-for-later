# Generic-link live acceptance results

Run on 12 September 2026 against the existing `api` Docker Compose PostgreSQL database. All 13 records remain in `saved_items` with tag `generic-link-live-qa`; the script in [`api/scripts/live-link-corpus.mjs`](../api/scripts/live-link-corpus.mjs) uses stable idempotency keys, so rerunning it inspects the same records.

| Category | Item ID | Status | Result |
| --- | ---: | --- | --- |
| IETF blog article URL | 89 | Complete | IETF title and text captured; the origin served the same blog-listing content as its blog index. |
| MDN documentation article | 101 | Complete | HTTP title, description, and body captured; some external images were rejected as unsupported media. |
| IETF blog index | 90 | Complete | Publication page captured. |
| PostgreSQL product site | 91 | Complete | Product title and text captured; one external image was rejected as unsupported media. |
| Hacker News thread | 92 | Complete | Thread title and text captured. |
| IETF static site | 93 | Complete | Site title, text, and images captured. |
| Notion JavaScript-heavy page | 94 | Partial | Metadata captured; `CONTENT_NOT_FOUND` because static HTML lacked readable body content. |
| Direct IETF JPEG | 95 | Complete | Image saved in the existing media archive. |
| IETF RFC redirect | 96 | Complete | Original IETF URL preserved; final canonical URL is `https://www.rfc-editor.org/rfc/rfc9110.html`. |
| Missing IETF page | 97 | Failed | Saved bookmark with `HTTP_404`. The live test exposed and fixed an unconsumed-response-body bug. |
| GitHub login | 98 | Partial | Page metadata captured with `LOGIN_REQUIRED`. |
| RFC PDF | 99 | Failed | Saved bookmark with `CONTENT_TYPE_UNSUPPORTED`; PDF extraction is outside this phase. |
| RFC plain text | 100 | Complete | Plain-text body captured. |

Final statuses: **9 complete, 2 partial, 2 failed**. The failures are expected test cases and remain visible in the app. The captured links are at the top of the saved-items list on this local database; open them to inspect text, source URLs, processing issues, and tags. No existing rows or media were removed.

The API was rebuilt from this PR branch using the existing `api` Compose project, PostgreSQL volume, and media directory. Web QA used Expo at `http://127.0.0.1:19006` against the Docker API at `http://127.0.0.1:3000`. The browser kept its token in session storage; neither screenshots nor this report contain it.

![Saved live corpus](screenshots/generic-link-live-corpus.png)

![Captured MDN article](screenshots/generic-link-live-mdn.png)
