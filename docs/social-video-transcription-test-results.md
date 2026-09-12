# Social video transcription test results

On 12 September 2026, the 14 video entries already saved in the local Docker
Postgres database were exercised and their outcomes were left in `saved_items`.
The source videos were downloaded to temporary local files. Videos with audio
were transcribed with Apple's on-device `SpeechTranscriber` on macOS 26; the
same speech engine is used by the iOS module. No media was uploaded to a
transcription service. Failed entries retain a safe error and a retry action.

| Database ID | Saved link | Result |
| --- | --- | --- |
| 15 | [X](https://x.com/darkfactorr/status/2098098438260888015?s=12) | No audio track |
| 29 | [LinkedIn](https://lnkd.in/p/grnYjjWg) | No audio track |
| 33 | [Threads share](https://www.threads.com/share/Gl0-EkEWT/) | No audio track |
| 36 | [Threads post](https://www.threads.com/@jpbuilds.dev/post/DdDd_qmDChI) | No audio track |
| 44 | [Instagram Reel](https://www.instagram.com/reel/DdCYVC5Bjca/) | Complete, 366 words |
| 47 | [Instagram post](https://www.instagram.com/p/DaMjBWeqGuV/) | Complete, 93 words |
| 50 | [Instagram TV variant](https://www.instagram.com/tv/DaMjBWeqGuV/) | Complete, 93 words |
| 51 | [X](https://x.com/DarkFactorr/status/2097758520313544818?s=20) | Audio present, no speech recognized |
| 52 | [X long video](https://x.com/iiiichigo_chan/status/2097752959526330501?s=20) | Complete, 7,053 words (32 minutes) |
| 53 | [X](https://x.com/SkyFootball/status/2097798508476555343?s=20) | Complete, 164 words |
| 60 | [X video variant](https://x.com/DarkFactorr/status/2097758520313544818/video/1) | Audio present, no speech recognized |
| 61 | [TikTok](https://www.tiktok.com/@butterflymoments.se/video/7672082875675675926) | Video CDN returned 403, including after re-enrichment |
| 64 | [TikTok embed variant](https://www.tiktok.com/embed/v2/7672082875675675926) | Complete, 9 words |
| 66 | [TikTok share variant](https://www.tiktok.com/share/video/7672082875675675926) | Complete, 9 words |

The saved outcomes are seven `complete` and seven `failed`. Each complete
entry has text in both `payload.transcript.text` and its corresponding
`payload.media[].transcript.text`; the web app displays the latter. Verify the
database directly with:

```sql
SELECT id, platform, payload->'transcript'->>'state' AS transcript_state,
       length(payload->'transcript'->>'text') AS transcript_chars
FROM saved_items
WHERE id IN (15, 29, 33, 36, 44, 47, 50, 51, 52, 53, 60, 61, 64, 66)
ORDER BY id;
```

The web app was checked against this Docker database: the Instagram transcript
was visible in the note detail, and the 32-minute X transcript rendered in full.
The iOS module and its MP4-to-M4A audio fallback compiled in an iOS 26.5
simulator build. The fallback was also exercised with the same AVFoundation code
on macOS. End-to-end foreground and background behavior on an iPhone remains a
device test; the database records above do not imply that the iOS app itself
processed these videos.
