import { enrichYouTubeUrl } from '../lib/capture/youtube/index.mjs';
import { enrichInstagramUrl } from '../lib/capture/instagram/index.mjs';
import { enrichTikTokUrl } from '../lib/capture/tiktok/index.mjs';
import { enrichLinkedInUrl } from '../lib/capture/linkedin/index.mjs';
import { enrichThreadsUrl } from '../lib/capture/threads/index.mjs';
import { enrichTwitterUrl } from '../lib/capture/twitter/index.mjs';
import { rawExtractionFromResult } from '../lib/capture/raw-extraction.mjs';
import {
  canonicalPayloadFromExtraction,
  writableSavedItem,
} from '../lib/saved-item.mjs';

// Representative public links from docs/links.md. This is an opt-in live smoke test.
const cases = [
  ['youtube', 'https://www.youtube.com/watch?v=2Xiljy4xzbc', enrichYouTubeUrl],
  ['youtube', 'https://www.youtube.com/shorts/GolBkTYpHJo', enrichYouTubeUrl],
  ['instagram', 'https://www.instagram.com/p/DcnChHjqVxl/', enrichInstagramUrl],
  [
    'instagram',
    'https://www.instagram.com/reel/DdCYVC5Bjca/',
    enrichInstagramUrl,
  ],
  [
    'tiktok',
    'https://www.tiktok.com/@butterflymoments.se/video/7672082875675675926',
    enrichTikTokUrl,
  ],
  ['linkedin', 'https://lnkd.in/p/gXrvRHKc', enrichLinkedInUrl],
  ['threads', 'https://www.threads.com/share/H2PDkq7BZ/', enrichThreadsUrl],
  [
    'twitter',
    'https://x.com/BarackObama/status/2086830104500474343',
    enrichTwitterUrl,
  ],
];

let failures = 0;
for (const [platform, url, enrich] of cases) {
  try {
    const result = await enrich(url);
    const raw = rawExtractionFromResult(result, url);
    if (!raw?.data?.sources)
      throw new Error('No raw provider data was retained');
    const item = writableSavedItem({
      itemType: 'social',
      platform,
      sourceUrl: url,
      processStatus: 'complete',
      annotation: '',
      tags: [],
      payload: canonicalPayloadFromExtraction(result),
      _rawExtraction: raw,
    });
    if (item.rawExtraction?.platform !== platform)
      throw new Error('Raw extraction was lost before API publication');
    console.log(
      JSON.stringify({
        platform,
        url,
        ok: true,
        normalizedBytes: JSON.stringify(item.payload).length,
        rawBytes: JSON.stringify(raw.data).length,
        sourceKeys: Object.keys(raw.data.sources),
      }),
    );
  } catch (error) {
    failures += 1;
    console.log(
      JSON.stringify({ platform, url, ok: false, error: error.message }),
    );
  }
}
if (failures) process.exitCode = 1;
