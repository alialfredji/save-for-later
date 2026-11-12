<!-- Hallmark pre-emit critique: Philosophy 5, Hierarchy 4, Execution 4, Specificity 4, Restraint 5, Variety 3. Concept review, not browser implementation validation. -->
# Link Extractor — design specification

## Direction

Audience: Ali, using a phone or desktop. Job: paste a link and save the useful text/media. Tone: utilitarian. These come from the brief. The concepts use Hallmark's modern-minimal guidance and a small shadcn/ui component vocabulary, adapted to a working utility rather than a marketing page.

The app starts with the input. The result is the product. No slogan, hero illustration, feature cards, dashboard sidebar, usage chart or decorative animation. The revised direction is a compact dark utility inspired by Linear: near-neutral charcoal, quiet surfaces, soft separators, Inter throughout, small outline icons and a restrained violet primary action. Content stays prominent; navigation recedes. Availability details appear beside affected content instead of repeated banners or a permanent expiry footer.

Ali's Penpot edits moved video/image downloads into the top action row and individual downloads onto the image tiles. This revision preserves both interaction decisions, removes the large bordered text container and replaces repeated Copy labels with icons. It is an original utility layout informed by [Linear's interface design principles](https://linear.app/now/behind-the-latest-design-refresh), not a claim of exact Linear parity. [Lucide](https://lucide.dev/guide/react/) supplies the interface icons; shadcn supplies the components. No additional icon library is necessary. Platform names remain readable without brand logos; supplied platform artwork can be added later.

This is a new tool: existing Expo screen structure does not constrain the web concept. All example authors, media, counts and transcript lines in the mockups are illustrative; they are not scraped records or proof of extraction.

## Open the designs

[Penpot — Link Extractor concept page](https://design.penpot.app/#/workspace?team-id=57949053-620f-8001-8008-c7b4af243a94&file-id=0f3fb038-01f9-8046-8008-ca402b582dd5&page-id=929306ce-6e02-805f-8008-ca40933e0755)

Created inside the user's supplied file `New File 2`, on a new page named `Link Extractor — concept`. The original `Page 1` was preserved.

| Board | Size | ID |
| --- | --- | --- |
| 01 · Desktop · Start | 1120 × 650 | `929306ce-6e02-805f-8008-ca4171f4bc8f` |
| 02 · Desktop · Result | 1120 × 940 | `929306ce-6e02-805f-8008-ca418a2a27ba` |
| 03 · Phone · Result | 390 × 1430 | `929306ce-6e02-805f-8008-ca41a18554a6` |
| 04 · Phone · Unavailable link | 390 × 650 | `929306ce-6e02-805f-8008-ca41b93305ab` |
| 05 · Phone · Download options | 390 × 704 | `929306ce-6e02-805f-8008-ca424f0cee07` |
| 06 · Phone · Recent links | 390 × 760 | `929306ce-6e02-805f-8008-ca4505fdf60c` |

All six boards use the Linear-inspired direction. Prototype navigation connects desktop Generate to the result, Recent to saved links, saved-result opening to the result, the separate Download options arrow to export options, and Close back to the phone result. The phone-sized Recent and Download options boards stand in for the corresponding desktop dialogs. These are Penpot shape mockups with imported Lucide SVGs; implementation will use actual shadcn components and `lucide-react`. Prototype navigation does not extract URLs, play video, copy data, change selections or download files. Example content is illustrative.

[Editable tldraw document](social-link-tool-plan.tldraw), saved at `/Users/alialfredji/dev/projects/save-for-later/docs/social-link-tool/social-link-tool-plan.tldraw`.

| Page | Purpose | Shapes |
| --- | --- | ---: |
| 01 · Product flow | Link → content → copy/download/export | 26 |
| 02 · Architecture | Browser, mac13 service, adapters, media, ASR and files | 23 |
| 03 · Scope and build order | Reuse/build/limits and implementation sequence | 19 |
| 04 · Browser history | Open saved text, open source, regenerate and media expiry | 26 |

tldraw uses editable shapes with bound arrows. Its four pages describe product flow and architecture; this visual revision does not change those architectural decisions.

## Layout and interaction specification

### Start

A visible Link label, URL input and Generate button. Input and action share a row where comfortable; on narrow phones the action may move to the next row. The phone result concept keeps the form compact above the actions. Paste and Enter both work. Empty input does not submit; invalid links get an inline explanation associated with the field. No page jump on validation. Clipboard-read permission is unnecessary: ordinary paste is enough.

Show up to three recent links below the form; omit this area when empty. Selecting a title opens the saved result immediately. Its separate Open original link opens the source in a new tab. A compact Recent button opens the full list in a dialog on desktop or sheet on phone. Add search only when the list is large enough to need it.

### Working

Use real stages: Reading link, Preparing media, Reading captions, Transcribing audio, Preparing ZIP. Do not invent completion percentages. Show retrieved text as soon as it exists; keep a Cancel action for pending work. Prevent duplicate submission while allowing the user to replace the link explicitly.

### Result

Source title, author and platform appear above a dedicated action toolbar. All primary actions precede the media on both desktop and phone. Desktop uses one toolbar row and media/text columns; phone uses a two-column action grid followed by one content column. Keep the desktop toolbar sticky while scrolling long content. On phone, keep the complete grid at the top in document flow so it does not obscure most of the viewport. Avoid nested vertical scroll panels. Do not show empty media containers when a post contains only text.

| Top action | Icon | One-click behavior |
| --- | --- | --- |
| Open original | `ExternalLink` | Open the source in a new tab. |
| Regenerate | `RefreshCw` | Fetch fresh content for the same saved record. |
| Download video | `Download` | Download the video directly; prepare it first if necessary. With multiple videos, download the active preview and identify it in the accessible label. |
| Download images | `Images` | Download all original post images/slides as one ZIP. |
| Download all | `Archive` | Start the complete default export immediately. |
| Copy all text | `Copy` | Copy labeled caption, transcript, captured comments and source information. |

The small arrow adjacent to Download all is a separate `Download options` button. It opens optional file selection; it is not a mandatory extra step before exporting. Hide media actions when the post has no applicable media. If media exists but is unavailable, expose the reason beside its disabled action or media item. Loading disables only the affected action and shows real progress/status; other successful content remains usable. Regenerate preserves the last good snapshot on failure.

The media view respects source aspect ratio. Carousels preserve source order. Every image has an always-visible download icon on a solid surface in its lower corner, separate from the button that opens a larger preview. Do not nest interactive buttons. The icon must not depend on hover or disappear over light/dark imagery. Download images in the top toolbar exports the whole group directly on phone and desktop. Each video/audio has its own transcript status and a download action; the active video's primary download is at the top. Play inline with native controls, no autoplay, `playsInline` and metadata-only preload; support seeking with server byte-range responses. If preparation is required, clicking Play shows Preparing video and then presents the player. A poster is labeled as a preview if no original can be fetched. Document page images remain numbered and separate from document text.

Caption copy preserves extracted text and meaningful line breaks. All text stays selectable. Put a Lucide Copy icon at the right of the caption and transcript headers and beside each individual comment; title/author and metadata fields have the same control inside Details. Tooltips and accessible labels say exactly what is copied: Copy caption, Copy transcript, Copy comment, Copy source URL. Avoid a button beside every sentence. Keep copy buttons separate from collapse/expand triggers. Transcript shows language and source (source captions or generated speech transcription). Timed lines seek the associated video when supported. A successful copy briefly changes Copy to Check and announces “Copied”; do not rely on a color change or a repeated toast. Clipboard failures leave text selectable and offer manual copy. Copy all text combines labeled sections in a predictable order and includes the original source URL.

Short captions, transcripts and the first captured comments can remain visible as shown in the concepts. Long transcripts/comments offer collapse/expand without removing the header's copy action; Details starts collapsed. Copying a section includes its full captured text, including content currently collapsed.

Comments show captured count, reported count when known and a label such as Public sample. Keep author, text, source link and parent relation where available. Empty/unavailable/unsupported states must remain distinguishable. A missing section should explain its state, not show an ambiguous blank tab.

Metadata is collapsible and readable: source URL, author, captured date, available original date/duration/dimensions/statistics. A structured JSON view and download are available within it. Unknown statistics use an em dash, not zero.

### Exports

Download all starts a ZIP containing the default captured text/metadata/comments/transcripts and original media without requiring a dialog. Download video and Download images are also direct top-level actions. The separate Download options arrow opens a dialog on desktop / sheet on phone with images, video, text, metadata and captured comments; only relevant categories appear. Defaults include everything available. Optional asset selection controls choose exact media IDs. Download ZIP confirms a customized export. Show count/size when known and list unavailable items in the export report. Plain text and JSON downloads are also available in their respective sections.

The user's browser downloads a single attachment. Show Preparing archive, Ready, Partial export or Failed. Retrying failed media should not re-extract successful text. An export-ready notice should remain reachable after the user scrolls through a long transcript.

### Failures and lifecycle

For an inaccessible link, explain the actual reason if known and offer Open original / Try another link. Use “Could not retrieve this link” for unknown causes rather than claiming login is required. For partial results, keep successful content actionable and place the issue near the affected section. Retry only when the failure is retryable. Expired media offers Prepare again; the rest of the saved result remains readable. Preparing media may fail if the source has changed or become inaccessible.

### Recent links and regeneration

Store URL, platform identity, title, author, capture time and bounded text/metadata snapshots in IndexedDB. Never store video/image binaries, provider secrets or signed media URLs in history. Opening a saved result reads its snapshot without starting network extraction or transcription. It shows when the snapshot was captured and whether media needs preparation.

Regenerate explicitly fetches fresh content and updates the same record. Keep the previous snapshot readable while working and on failure; do not mix old and new sections silently. A retry after a connection interruption reuses the request's idempotency key; a deliberate Regenerate gets a new request key. Cancel or switching records must not allow a late response to replace the wrong view.

Recent rows expose Open saved result and Open original, with Regenerate and Remove in a small More menu. Remove supports Undo. Export links / Import links saves and restores safe JSON records; import validates input and does not start extraction. Keep the browser-storage explanation here, away from the main result. No accounts or cross-device sync initially. Clearing site data can remove history; temporary server media expires independently. Storage/quota failure must not prevent current-result copying or downloads. Detailed limits and eviction behavior are in [the implementation plan](plan.md).

## Component map

| UI role | shadcn/ui starting point |
| --- | --- |
| URL form | Field / Label, Input, Button |
| Top action row/grid | Button, ButtonGroup for Download all/options; responsive layout |
| Copy and per-image download | Button with icon variant, Tooltip, accessible label |
| Recent links and actions | Dialog / Sheet, DropdownMenu, Button; Input when search is useful |
| Progress | Spinner, status text; Progress only when byte totals exist |
| Section selection | Collapsible/Accordion for long text and Details; copy controls outside the trigger |
| Partial/failure state | Alert, small text Badge |
| Asset selection | Checkbox and accessible row labels |
| Preview/export options | Dialog on desktop, Sheet on phone |
| Copy/download feedback | Check icon and live status; toast for download readiness/errors only when needed |
| Separators/metadata | Separator and a simple definition list |

Use native `<video controls>`/`<audio controls>` for media playback. No custom player framework initially. Native image element with alt text and a button/link for actions. No hidden hover-only download controls on phones.

Use `lucide-react` consistently: `Copy`, `Check`, `Download`, `ExternalLink`, `RefreshCw`, `Images`, `Archive`, `Link2`, `History`, `ChevronDown`, `ChevronRight`, `X`, `Ellipsis` and `ArrowRight`. Use shadcn Button variants and semantic tokens. Icons inside buttons use the component's sizing and `data-icon`; decorative SVGs are hidden from assistive technology while icon-only buttons carry accessible names. Lucide SVG artwork in these concepts comes from its official repository at tag `0.468.0`; implementation should use its installed package rather than copying SVGs from the mockup.

## Tokens and accessibility targets

| Token | Concept value |
| --- | --- |
| `color.paper` | `#171719` |
| `color.ink` | `#ECECEE` |
| `color.muted` | `#A0A0A8` |
| `color.border` | `#303034` |
| `color.canvas` | `#101012` |
| `color.surface` | `#202024` |
| `color.primary` | `#6356C9` |
| `color.focus`, `color.previewMuted` | `#B7B3CC` |
| `color.preview` | `#0B0B0D` |
| `font.body` | Inter, then system sans-serif fallback |
| `font.productName` | Inter 600; Inter 600 for section headings |
| `radius.control` | 6 px; 8 px for media surfaces |
| `height.control` | 36–40 px desktop; at least 44 px on touch devices |
| `space` | 4/8/12/16/24/32/48 px |

Portable OKLCH values and shadcn semantic mappings are in [tokens.css](tokens.css); they are a design handoff, not imported into the existing Save for Later app. Checked color pairs: body/canvas 16.11:1, muted/canvas 7.32:1 and white/primary 5.67:1. These checks do not replace rendered interface accessibility testing.

Implementation must keep body text readable, input text at least 16 px on phone, 44 px touch areas even for small icons, no horizontal overflow, visible keyboard focus and programmatically associated labels/errors. Progress updates use an appropriate live region without repeatedly announcing every poll. Availability is explained in text, not color alone. Honor reduced motion. Use a short opacity/background transition for hover; no decorative entrance animation and no delayed focus ring.

Test layout at 320, 375, 414, 768 and desktop widths. Break the two-column result into one column when content no longer fits comfortably. At narrow widths where full download labels cannot fit side by side, put those buttons on separate full-width rows; never hide them in overflow menus, shrink targets or wrap button text. The form may also stack. Long source URLs wrap outside the editable input; grids use `minmax(0, 1fr)`. Do not use CSS clipping to conceal a layout error.

## Verification boundary

The revised Penpot desktop and phone result boards were exported and visually inspected. All six boards passed settled child-containment checks; 30 navigation targets were wired across shapes, labels and icon groups. The existing four-page tldraw document remains the architectural plan; its last revision had zero reported diagram lints.

These are editable design concepts. Browser keyboard behavior, actual downloads, mobile Safari, responsive breakpoints, screen-reader behavior and live extraction remain implementation acceptance work. No responsive web application has been built or deployed in this turn.
