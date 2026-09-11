import { readFile } from 'node:fs/promises';
import {
  enrichInstagramUrl,
  canHandleInstagramUrl,
} from '../lib/capture/instagram/index.mjs';

const document = await readFile(
  new URL('../../docs/links.md', import.meta.url),
  'utf8',
);
const urls = [...new Set(document.match(/https?:\/\/[^\s)]+/g))].filter(
  canHandleInstagramUrl,
);
let failures = 0;
for (const url of urls) {
  try {
    const result = await enrichInstagramUrl(url);
    console.log(
      JSON.stringify({
        ok: true,
        url,
        identity: result.identity,
        title: result.content.title?.slice(0, 150),
        author: result.content.author,
        captionLength: result.content.body.length,
        media: result.media.map((entry) => entry.kind),
        stats: result.content.stats,
        transcript: result.transcript.state,
        warnings: result.warnings,
      }),
    );
  } catch (error) {
    failures += 1;
    console.log(
      JSON.stringify({
        ok: false,
        url,
        code: error.code,
        error: error.message,
      }),
    );
  }
}
console.log(JSON.stringify({ tested: urls.length, failures }));
if (failures) process.exitCode = 1;
