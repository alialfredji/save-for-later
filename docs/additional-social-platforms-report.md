# Additional Social Platforms Report

This report lists potentially useful social and content platforms that are not
part of the current share-payload test matrix. It is research only; none of
these platforms have been added to source detection.

## Recommended additions

| Priority | Platform | Domains to consider                                       | Representative URL shapes                                                                                   | Notes                                                                                                                        |
| -------- | -------- | --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| 1        | Facebook | `facebook.com`, `fb.com`, `fb.watch`                      | `/{page}/posts/{id}`, `/story.php?story_fbid=…`, `/reel/{id}`, `/watch/?v=…`, `/share/…`, `fb.watch/{code}` | The largest obvious omission. Many pages are login-gated, but inspecting the raw share payload remains useful.               |
| 2        | Bluesky  | `bsky.app`, `go.bsky.app`                                 | `/profile/{handle}/post/{rkey}`, `/profile/{did}/post/{rkey}`, `/profile/{handle}`                          | Public post URLs have a consistent centralized web shape despite using AT Protocol identifiers underneath.                   |
| 3        | Mastodon | Any Mastodon instance domain                              | `/@{user}/{statusId}`, sometimes `/users/{user}/statuses/{id}`                                              | A hostname allowlist cannot cover Mastodon. Identification should use HTML, ActivityPub, or NodeInfo metadata after capture. |
| 4        | Tumblr   | `tumblr.com`, `*.tumblr.com`, `t.umblr.com`               | `tumblr.com/{blog}/{postId}/{slug}`, `{blog}.tumblr.com/post/{postId}/{slug}`                               | Current and legacy permalink formats coexist.                                                                                |
| 5        | Medium   | `medium.com`, `link.medium.com`, arbitrary custom domains | `/@{user}/{slug}-{id}`, `/{publication}/{slug}-{id}`, `link.medium.com/{code}`                              | Custom publication domains create the same detection limitation as Substack.                                                 |
| 6        | Telegram | `t.me`, `telegram.me`, `telegram.dog`                     | `/{channel}/{messageId}`, `/s/{channel}/{messageId}`, `/{username}`, `/+{invite}`                           | Only public channel and group posts are useful extraction targets. Private links should remain raw captures.                 |
| 7        | Twitch   | `twitch.tv`, `clips.twitch.tv`                            | `/{channel}`, `/videos/{id}`, `clips.twitch.tv/{slug}`, `/{channel}/clip/{slug}`                            | Provides useful live, expired, subscriber-only, clip, and recorded-video test states.                                        |
| 8        | Snapchat | `snapchat.com`, `t.snapchat.com`, `story.snapchat.com`    | `/add/{username}`, `/spotlight/{id}`, `/t/{code}`, public story URLs                                        | Much of the content is temporary, app-only, or authenticated, making raw payload testing more useful than public extraction. |

## Secondary candidates

| Platform    | Domains to consider                           | Representative URL shapes                                         | Notes                                                                              |
| ----------- | --------------------------------------------- | ----------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Discord     | `discord.com`, `discordapp.com`, `discord.gg` | `/channels/{guildId}/{channelId}/{messageId}`, invite links       | Message links generally require server membership and authentication.              |
| Quora       | `quora.com`, `qr.ae`                          | `/{question-slug}`, `/profile/{user}`, `qr.ae/{code}`             | Public pages are useful, but login and anti-bot screens are common.                |
| Hacker News | `news.ycombinator.com`                        | `/item?id={id}`, `/user?id={name}`                                | A simple, publicly readable baseline for link and discussion extraction.           |
| Lemmy       | Any Lemmy instance domain                     | `/post/{id}`, `/c/{community}`, `/u/{user}`                       | Federated like Mastodon, so detection must not depend on a fixed domain list.      |
| Vimeo       | `vimeo.com`, `player.vimeo.com`               | `/{videoId}`, `/channels/{channel}/{videoId}`, `/video/{videoId}` | More media platform than social network, but useful for video payload comparisons. |

## Suggested testing order

1. Facebook
2. Bluesky
3. Mastodon
4. Tumblr
5. Medium
6. Telegram public posts
7. Twitch
8. Snapchat

This order first covers the largest missing network, then a modern public social
network, federated detection, custom-domain publishing, public messaging posts,
and additional video and ephemeral-content states.

## Detection considerations

- Path-independent hostname matching is sufficient for centralized platforms
  such as Facebook, Bluesky, Tumblr, Telegram, Twitch, and Snapchat.
- Mastodon and Lemmy require metadata-based detection because every instance can
  use a different hostname.
- Medium custom domains cannot reliably be identified from the shared URL alone.
  They require page metadata inspection or a maintained domain registry.
- Facebook outbound wrappers such as `l.facebook.com/l.php`, Discord invites,
  and private Telegram links are not stable content identities. Preserve their
  raw payloads, but do not treat them as reliably extractable public posts.
- Authentication failure must never discard the original shared URL or payload.

## Primary references

- [Facebook Embedded Posts](https://developers.facebook.com/docs/plugins/embedded-posts/)
- [Bluesky post documentation](https://docs.bsky.app/docs/advanced-guides/posts)
- [Mastodon posting documentation](https://docs.joinmastodon.org/user/posting/)
- [Tumblr API documentation](https://www.tumblr.com/docs/en/api/v2)
- [Telegram public post widgets](https://core.telegram.org/widgets/post)
- [Twitch video and clip documentation](https://dev.twitch.tv/docs/embed/video-and-clips/)
- [Discord message documentation](https://discord.com/developers/docs/resources/message)
- [Official Hacker News API](https://github.com/HackerNews/API)
- [Vimeo oEmbed documentation](https://developer.vimeo.com/api/oembed/videos)
