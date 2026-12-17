# Link Extractor — short plan

**One job:** paste a link, press Generate, copy text or download the available assets.

**Build:** one GitHub repository, one package.json and lockfile: `web/` for React + TypeScript + Vite + actual shadcn/ui components, `server/` for Fastify, `shared/` for safe schemas, and `deploy/` plus deployment instructions. Fastify serves the built UI and API together on the server.

**Reuse:** eight existing social extractors, web parsing, normalization, safe media downloading, `yt-dlp` integration, and the existing server ASR request pattern.

**Add:** an independent extraction API, server video/audio transcription, honest per-section availability, streamed individual downloads, ZIP exports, a minimal responsive interface, browser history and temporary cleanup.

**Platforms:** YouTube, Instagram, TikTok, LinkedIn, Threads, X, Reddit, Substack; ordinary web pages as a fallback. Comments are currently partial on Threads/LinkedIn/Reddit and generally not collected in full elsewhere. Reddit/Substack video downloading needs new resolution work.

**Screen:** a compact, dark Linear-inspired interface using shadcn and Lucide. Above the content: Open original, Regenerate, Download video, Download images, Download all and Copy all text. Download all starts immediately; its separate arrow opens optional export settings. Each image has a download icon; caption, transcript and each comment have copy icons. Videos play inline. Phone puts the actions in a grid above the media; desktop keeps one toolbar above media/text columns.

**Saved links:** a compact Recent list stores links and bounded text/metadata snapshots in IndexedDB in this browser. Click a row to reopen; Open original opens the source; Regenerate refreshes the same entry and keeps the last good snapshot if it fails. Server media expires independently and can be prepared again. History is device/browser-specific; Export links transfers the list.

**Build order:** contract/fixtures → extractors → media/jobs → transcripts → exports → responsive UI → live validation and private server deployment.

**Keep small:** one active result, local Recent list, temporary media, no server database, no feed, no collections, no social scheduling. Downloaded files are the durable media copy.

**Evidence:** 151 targeted existing tests passed. No current provider-wide live claim; no application implementation or deployment in this planning turn.

![Product flow: paste a link, extract content, copy or download, export ZIP](product-flow.jpg)

- [Comprehensive analysis and code map](analysis.md)
- [Implementation plan and independent tasks](plan.md)
- [Design specification and Penpot link](design.md)
- [Deployment instructions](deployment.md)
- [Editable tldraw plan](social-link-tool-plan.tldraw)
- [Browser history flow preview](browser-history.jpg)
