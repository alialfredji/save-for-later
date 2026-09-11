# Share payload phone test

> **Historical test record:** Supabase references below describe the system under
> test at that time. For current physical-device setup and acceptance testing,
> use `docs/phone-testing.md`.

This build saves one `saved_items` row whenever Expo receives a share. The test
matrix from `docs/links.md` is YouTube, X, LinkedIn, Instagram, Threads, TikTok,
Substack, Reddit, Pinterest, and generic websites opened in Safari.

Each row keeps the complete JSON values exposed to JavaScript by Expo SDK 57:

- `payload.expo.shared_payloads`: Expo's synchronous, unresolved snapshot of the
  values selected from the iOS `NSItemProvider` instances.
- `payload.expo.resolved_shared_payloads`: Expo's resolved snapshot, including
  copied file URI, content type, MIME type, size, and original name when present.
- `payload.expo.resolution_error`: the resolution error, if Expo returned one.

The source label is inferred from the shared URL. A URL outside the nine named
platform host groups is labeled `Safari`, because iOS and Expo do not expose the
identity of the app that initiated a share. In this controlled test, `Safari`
therefore represents the generic website/article cases in `docs/links.md`.

## URL coverage

Source detection is based on the hostname, not the path. Consequently, new post
path formats on a recognized platform domain remain classified correctly.

| Source    | Recognized domains                                                       | Useful shapes to test                                                                      |
| --------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| YouTube   | `youtube.com` and all subdomains, `youtu.be`, `youtube-nocookie.com`     | `/watch?v=…`, `/shorts/…`, `/live/…`, `/clip/…`, `/post/…`, `/playlist?list=…`, `/@handle` |
| X         | `x.com` and subdomains, `twitter.com` and subdomains, `t.co`             | `/user/status/…`, `/i/status/…`, `/i/article/…`, profiles, shortened outbound links        |
| LinkedIn  | `linkedin.com` and subdomains, `lnkd.in`                                 | `/posts/…`, `/feed/update/…`, `/pulse/…`, `/newsletter/…`, `/in/…`, `/company/…`           |
| Instagram | `instagram.com` and subdomains, `instagr.am`, `ig.me`                    | `/p/…`, `/reel/…`, `/stories/…`, `/share/…`, profiles                                      |
| Threads   | `threads.com` and subdomains, `threads.net` and subdomains               | `/@handle/post/…`, `/share/…`, profiles                                                    |
| TikTok    | `tiktok.com` and all subdomains, including `vm`, `vt`, and `m`           | `/@handle/video/…`, `/@handle/photo/…`, `/t/…`, profiles                                   |
| Substack  | `substack.com` and all publication subdomains                            | `/@handle/note/…`, `/profile/…/note/…`, `/home/post/…`, `/chat/…`, `/p/…`                  |
| Reddit    | `reddit.com` and subdomains, `redd.it`, `reddit.app.link`                | `/r/…/comments/…`, `/r/…/s/…`, `/comments/…`, `/user/…`                                    |
| Pinterest | `pinterest.com` and subdomains, regional `pinterest.*` domains, `pin.it` | `/pin/…`, `/ideas/…`, board and profile links                                              |
| Safari    | Any other HTTP or HTTPS hostname                                         | Generic websites and articles                                                              |

Substack publications can use completely unrelated custom domains. Those URLs
cannot be identified as Substack from the share payload alone and will initially
be labeled `Safari`. Correcting that label requires later page inspection for
Substack metadata or maintaining a list of known custom publication domains.

`NSItemProvider` itself is not JSON and Expo selects one supported representation
per provider. Therefore `shared_payloads` is the entire raw JSON Expo preserves,
not every registered native type or source-app session data. Do the first test
round with this capture before deciding whether a custom native diagnostic share
extension is useful.

The share extension immediately opens the main app. Wait until the new note is
visible before closing it; that confirms the Supabase insert completed and Expo's
stored payload was cleared.

Run this in the Supabase SQL editor after testing:

```sql
select
  id,
  created_at,
  user_id,
  payload ->> 'source' as source,
  jsonb_pretty(payload -> 'expo' -> 'shared_payloads')
    as expo_unresolved_payload,
  jsonb_pretty(payload -> 'expo' -> 'resolved_shared_payloads')
    as expo_resolved_payload,
  jsonb_pretty(payload) as entire_saved_payload
from public.saved_items
where payload ->> 'kind' = 'share_capture'
  and payload ->> 'source' in (
    'YouTube',
    'X',
    'LinkedIn',
    'Instagram',
    'Threads',
    'TikTok',
    'Substack',
    'Reddit',
    'Pinterest',
    'Safari'
  )
order by created_at desc;
```
