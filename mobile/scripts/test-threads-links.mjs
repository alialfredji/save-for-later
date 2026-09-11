import { readFile } from 'node:fs/promises';
import {
  canHandleThreadsUrl,
  enrichThreadsUrl,
} from '../lib/capture/threads/index.mjs';

const document = await readFile(
  new URL('../../docs/links.md', import.meta.url),
  'utf8',
);
const urls = [...new Set(document.match(/https?:\/\/[^\s)]+/g))].filter(
  canHandleThreadsUrl,
);
let failures = 0;
for (const url of urls) {
  try {
    const result = await enrichThreadsUrl(url);
    console.log(
      JSON.stringify({
        ok: true,
        url,
        identity: result.identity,
        author: result.content.author,
        bodyLength: result.content.body.length,
        media: result.media.map((entry) => entry.kind),
        stats: result.content.stats,
        transcript: result.transcript.state,
        replies: result.conversation.capturedCount,
        truncated: result.conversation.truncated,
        relations: result.relations.length,
      }),
    );
  } catch (error) {
    failures += 1;
    console.log(JSON.stringify({ ok: false, url, error: error.message }));
  }
}
console.log(JSON.stringify({ tested: urls.length, failures }));
if (failures) process.exitCode = 1;
