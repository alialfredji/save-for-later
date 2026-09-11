import { readFile } from 'node:fs/promises';
import { enrichTikTokUrl } from '../lib/capture/tiktok/index.mjs';

const document = await readFile(
  new URL('../../docs/links.md', import.meta.url),
  'utf8',
);
const urls = [
  ...new Set(document.match(/https?:\/\/[^\s)<>]*tiktok\.com[^\s)<>]*/g) || []),
];
let failures = 0;
for (const url of urls) {
  try {
    const result = await enrichTikTokUrl(url);
    console.log(
      JSON.stringify({
        url,
        ok: true,
        identity: result.identity,
        title: result.content.title,
        author: result.content.author,
        media: result.media.length,
        transcript: result.transcript.state,
        warnings: result.warnings,
      }),
    );
  } catch (error) {
    failures++;
    console.log(JSON.stringify({ url, ok: false, error: error.message }));
  }
}
if (!urls.length || failures) process.exitCode = 1;
