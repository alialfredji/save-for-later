# Local social-video transcription plan

## Decision

Save the social post first, then transcribe its videos as a separate, durable,
single-worker enrichment job on iOS.

For iOS 26 and later, reuse the proven native `SpeechAnalyzer` /
`SpeechTranscriber` approach from `share-inbox`. Download each video to the app
cache and let `AVAudioFile` read the audio track directly from the MP4. Export an
audio-only file with AVFoundation only when the container cannot be read
directly.

Do not add Whisper, a media-processing backend, manual time chunking, parallel
video jobs, or permanent video storage in the first version.

## Why this fits the current app

The current capture flow already has the correct first half:

1. `prepareCapturePayload` creates a small local receipt immediately.
2. `local-first.js` persists it and independently publishes it through the
   existing sync queue.
3. `runCaptureEnrichment` resolves the social page and normalizes its ordered
   `media` array.
4. Platform adapters mark a missing public video transcript as unavailable.

Video transcription should begin only after step 3, because the share extension
usually supplies a post URL rather than durable video bytes. This keeps saving
fast and makes transcription an optional enrichment rather than a condition of
capture success.

The older `share-inbox` implementation validates the hard technical part. It:

- downloaded a temporary MP4;
- serialized all transcription through one promise chain;
- used Apple's iOS 26 long-form speech APIs;
- read supported MP4 audio tracks without a conversion pass;
- removed temporary media in `finally`;
- completed real X inputs of roughly 71 and 128 minutes.

Its orchestration should not be copied verbatim. The promise chain and in-memory
sets were not a durable queue, and work only continued while the app remained
alive.

## Processing flow

```text
share URL
  -> save local receipt
  -> enqueue normal cloud publish
  -> enrich social post
  -> public transcript exists? save it and stop
  -> no transcript + downloadable video(s)? enqueue local transcription
  -> process videos sequentially
  -> save transcript result
  -> existing cloud publish queue syncs the changed payload
```

The share extension must never download or transcribe media. It should finish
after the local receipt is durable.

## Minimal payload shape

Keep job state inside the saved payload so local persistence, cloud sync, and the
existing item subscription continue to be the single source of truth.

```js
{
  transcript: {
    state: 'pending', // pending | running | complete | partial | failed | unavailable | not_applicable
    engine: 'apple_speech_transcriber',
    text: '',
    items: [
      {
        media_index: 0,
        state: 'pending', // pending | running | complete | failed
        text: '',
        error: null
      }
    ]
  },
  jobs: {
    enrichment: { /* existing */ },
    transcription: {
      state: 'pending',
      attempts: 0,
      updated_at: 'ISO-8601 timestamp',
      error: null
    }
  }
}
```

`media_index` deliberately refers to the ordered, already-saved `media` array.
It avoids introducing another identity system in version 1. Do not re-enrich an
item while its transcription job is running. A retry may re-enrich first to
refresh an expired media URL, then rebuild the per-media work list.

Overall result rules:

- `complete`: every selected video completed;
- `partial`: at least one completed and at least one failed;
- `failed`: every selected video failed;
- `unavailable`: videos exist but none has a usable download URL;
- `not_applicable`: no root video exists;
- an existing public transcript remains `complete` and creates no local job.

For one video, `transcript.text` is its text. For multiple videos, join completed
items in carousel order with simple `Video 1`, `Video 2` headings. Preserve each
item result separately so a failed slide can be retried without repeating the
others.

## Queue behavior

Use one small module, separate from the cloud publishing queue, but persist its
state through the item payload:

- scan saved items after local state loads and whenever items change;
- claim only one `pending` transcription job at a time;
- write `running` and increment `attempts` before downloading;
- process carousel videos in their saved order, also one at a time;
- write only meaningful state transitions, not high-frequency progress updates;
- on launch, change stale `running` work back to `pending`;
- cancel the native task when the OS expires execution, preserving completed
  carousel items;
- delete cached media after each attempt and sweep abandoned cache files at
  startup.

Automatic retries should be conservative. Retry transient download errors once
after refreshing the post's enrichment data. Permission denial, unsupported
locale, no audio track, private/deleted content, and unsupported iOS versions
should wait for an explicit user retry or configuration change.

The first implementation may run while the app is active and resume durably on
the next launch. If real-device testing shows that users commonly background the
app during long videos, add an iOS 26 `BGContinuedProcessingTask` wrapper as the
next step. It is a better match than assuming ordinary JavaScript keeps running;
the system can continue a user-started CPU/network job and exposes cancellation.
A later opportunistic `BGProcessingTask` may drain queued work when iOS chooses,
but it must never be the only completion mechanism because its launch time is
not guaranteed.

## Long-video efficiency

- Download to a file, never into a JavaScript byte array.
- Keep exactly one download/recognition task active.
- Pass the local file URL across the native bridge, never media bytes or partial
  transcript events.
- Let `SpeechAnalyzer` stream samples from `AVAudioFile`; do not load the full
  decoded audio into memory.
- Skip audio extraction when `AVAudioFile` can open the MP4.
- If extraction is required, export audio to the same cache directory and delete
  both files after the attempt.
- Persist only final text per video. Do not sync temporary media or signed CDN
  URLs as durable assets.
- Record duration, downloaded bytes, download time, recognition time, and total
  time only on completion/failure. These few fields are enough to find real
  performance problems later.

Apple's legacy `SFSpeechRecognizer` file path is acceptable only as a best-effort
fallback for videos under 55 seconds. Longer inputs should clearly require iOS
26 rather than being split into fragile one-minute requests.

## Platform and carousel policy

Make eligibility capability-based, not a growing platform switch:

```text
media.kind === 'video'
and media has a currently usable direct resource URL
and no public transcript already exists
```

Version 1 should enable the platforms whose current adapters already expose a
direct downloadable MP4 in real testing: Instagram Reels/video carousel items,
TikTok videos, and X videos. LinkedIn and Threads automatically become eligible
when their normalized media entry exposes a validated direct video resource;
otherwise show `unavailable`, not a generic processing failure.

Handle all video items in an Instagram carousel. Limiting transcription to the
first video makes the saved post silently incomplete and adds little technical
simplicity once processing is already sequential. Images are skipped. A
carousel with two videos creates two per-media items and one parent job.

Remote playback URLs from social HTML are often signed and short-lived. Treat
them as immediate inputs, not stable identifiers. If a download reports an
authorization/expiry error, rerun platform enrichment once to obtain a fresh URL
before marking that media item failed.

## Native module boundary

Port the small `later-speech-transcriber` Expo module rather than introducing a
general media framework. Its JavaScript surface should stay narrow:

```ts
isAvailable(): boolean
transcribeFile(uri: string, locale: string): Promise<string>
cancel(): void
```

The Swift implementation owns:

- iOS 26 availability checks;
- locale matching and Apple model installation;
- `AVAudioFile` streaming into `SpeechAnalyzer`;
- optional AVFoundation audio export fallback;
- cancellation and actionable error codes.

The JavaScript layer owns download policy, queue state, retries, result merging,
telemetry, and cache cleanup.

Do not require microphone permission for processing an existing file. The app
does need the speech-recognition usage description and authorization. Existing
voice-note recording may independently require microphone permission.

## Security and privacy

- Audio/video is downloaded to the app cache and never uploaded for
  transcription.
- The resulting transcript follows the current saved-item sync behavior; the UI
  should not imply that the transcript remains device-only if payloads sync to
  Supabase.
- Do not persist cookies, authorization headers, signed URLs, or full source
  HTML in job errors or telemetry.
- Keep network requests credential-free and apply adapter-owned CDN host rules,
  redirect limits, timeouts, content-type checks, and a configurable file-size
  ceiling.
- Check available disk space before large downloads and report a recoverable
  `insufficient_storage` error.
- Use opaque item/media identifiers in cache filenames and strip unsafe
  characters.
- Delete partial downloads, converted audio, and completed source media even on
  cancellation or app recovery.

## UI behavior

The post is usable as soon as it is saved. Transcript UI reflects the separate
job without blocking content:

- `pending`: "Waiting to transcribe video"
- `running`: "Transcribing video 1 of 3"
- `complete`: transcript tab/content
- `partial`: completed transcripts plus "Retry 1 failed video"
- `failed`: concise reason and "Try again"
- `unavailable`: "This platform did not provide downloadable video"

Do not promise percentage progress in version 1. The download and Apple speech
pipeline do not provide one consistent end-to-end percentage, and frequent
payload updates would unnecessarily enter the cloud publishing queue.

## Implementation sequence

### Phase 1: durable foreground pipeline

1. Port and rename the native long-form speech module.
2. Add a small file downloader/cache helper with cleanup and telemetry.
3. Add pure payload helpers: eligibility, enqueue, claim, complete, fail, retry,
   and stale-running recovery.
4. Add a serialized worker that reacts to the existing saved-item subscription.
5. Enqueue transcription after capture enrichment completes.
6. Add transcript states and retry actions to the item UI.
7. Cover Instagram multi-video carousels from the beginning.

### Phase 2: background continuation, only if measurements justify it

1. Wrap an active user-started job in `BGContinuedProcessingTask` on iOS 26.
2. Connect expiration/cancellation to the native transcriber and downloader.
3. Optionally schedule `BGProcessingTask` for deferred queue draining.

### Phase 3: compatibility, only when demanded

- Add audio export for containers `AVAudioFile` cannot read.
- Add short-file fallback on older iOS versions.
- Consider a bundled speech model only if Apple locale/device coverage becomes a
  measured product problem.

## Tests and acceptance criteria

Pure unit tests:

- no job for an existing public transcript or a post without video;
- one job with ordered items for a mixed image/video carousel;
- claim is idempotent and only one worker runs;
- stale `running` becomes `pending` after launch;
- completed carousel items survive interruption and are not repeated;
- parent result becomes complete, partial, failed, or unavailable correctly;
- retry refreshes expired media metadata once;
- errors and persisted telemetry contain no signed URL or request headers.

Physical-device checks:

- 1-, 3-, 60-, and 120-minute videos;
- foreground, screen lock/background, force quit, relaunch, and low-storage cases;
- Wi-Fi interruption during download;
- denied speech permission and missing locale model;
- Instagram carousel containing image/video/video/image;
- cache directory is empty after success, failure, and cancellation;
- original post remains visible and synced throughout processing.

Phase 1 is complete when capture never waits for transcription, queued work
survives relaunch, a two-hour supported MP4 completes without excessive memory
growth, all carousel videos are represented, and every failure has a safe retry
path.

## Primary references

- Apple, SpeechAnalyzer:
  https://developer.apple.com/documentation/speech/speechanalyzer
- Apple, AssetInventory:
  https://developer.apple.com/documentation/speech/assetinventory
- Apple, BGContinuedProcessingTask:
  https://developer.apple.com/documentation/backgroundtasks/performing-long-running-tasks-on-ios-and-ipados
- Apple, BGProcessingTaskRequest:
  https://developer.apple.com/documentation/backgroundtasks/bgprocessingtaskrequest
- Apple, AVAssetExportSession:
  https://developer.apple.com/documentation/avfoundation/avassetexportsession

