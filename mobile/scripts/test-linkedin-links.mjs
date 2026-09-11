import { readFile } from 'node:fs/promises';
import {
  canHandleLinkedInUrl,
  enrichLinkedInUrl,
} from '../lib/capture/linkedin/index.mjs';

const source = await readFile(
  new URL('../../docs/links.md', import.meta.url),
  'utf8',
);
const links = [...new Set(source.match(/https?:\/\/[^\s)]+/g))].filter(
  canHandleLinkedInUrl,
);
let failures = 0;
for (const url of links) {
  try {
    const result = await enrichLinkedInUrl(url);
    console.log(
      JSON.stringify({
        ok: true,
        url,
        identity: result.identity,
        title: result.content.title,
        author: result.content.author,
        bodyCharacters: result.content.body.length,
        media: result.media.map((m) => m.role || m.type),
        comments: result.relations.filter((r) => r.type === 'comment').length,
        transcript: result.transcript,
        warnings: result.warnings,
      }),
    );
  } catch (error) {
    failures += 1;
    console.log(JSON.stringify({ ok: false, url, error: error.message }));
  }
}
if (!links.length || failures) process.exitCode = 1;
