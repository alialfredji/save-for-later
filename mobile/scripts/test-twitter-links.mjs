import { readFile } from 'node:fs/promises';
import { enrichTwitterUrl } from '../lib/capture/twitter/index.mjs';

const document = await readFile(
  new URL('../../docs/links.md', import.meta.url),
  'utf8',
);
const urls = [
  ...new Set(
    document.match(
      /https?:\/\/(?:www\.|mobile\.)?(?:x\.com|twitter\.com|t\.co)\/[^\s)<>]+/g,
    ) || [],
  ),
];
let failures = 0;
function summarizeChild(child) {
  return {
    type: child.identity?.objectType,
    state: child.state,
    bodyCharacters: child.content?.body?.length || 0,
    media: child.media?.length || 0,
    children: (child.relatedItems || []).map(summarizeChild),
  };
}
for (const url of urls) {
  try {
    const result = await enrichTwitterUrl(url);
    console.log(
      JSON.stringify({
        url,
        ok: true,
        identity: result.identity,
        author: result.content.author,
        bodyCharacters: result.content.body.length,
        media: result.media.map(({ kind }) => kind),
        transcript: result.transcript.state,
        children: result.relatedItems.map(summarizeChild),
        warnings: result.warnings,
      }),
    );
  } catch (error) {
    failures++;
    console.log(JSON.stringify({ url, ok: false, error: error.message }));
  }
}
console.log(
  JSON.stringify({
    summary: true,
    total: urls.length,
    passed: urls.length - failures,
    failed: failures,
  }),
);
if (!urls.length || failures) process.exitCode = 1;
