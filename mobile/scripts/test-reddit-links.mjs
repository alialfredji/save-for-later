import { readFile } from 'node:fs/promises';

const text = await readFile(
  new URL('../../docs/links.md', import.meta.url),
  'utf8',
);
const section = text.split(/^# Reddit\s*$/m)[1]?.split(/^# /m)[0] || '';
const links = [
  ...section.matchAll(/https:\/\/www\.reddit\.com\/r\/[^\s]+/g),
].map(([url]) => url);
const apiUrl = process.env.API_URL?.replace(/\/$/, '');
const token = process.env.API_TOKEN;
if (!apiUrl || !token) {
  process.stderr.write(
    'Set API_URL and API_TOKEN for the running Fastify API.\n',
  );
  process.exit(2);
}

for (const sourceUrl of links) {
  try {
    const response = await fetch(`${apiUrl}/v1/reddit/capture`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ sourceUrl }),
    });
    const body = await response.json();
    if (!response.ok) {
      console.log(
        JSON.stringify({
          sourceUrl,
          status: response.status,
          code: body?.error?.code || 'UNKNOWN',
        }),
      );
      continue;
    }
    const payload = body.payload || {};
    console.log(
      JSON.stringify({
        sourceUrl,
        platformItemId: body.identity?.platformItemId,
        canonicalUrl: body.identity?.canonicalUrl,
        status: body.processStatus,
        rootTextLength: payload.content?.text?.length || 0,
        author: Boolean(payload.author?.name),
        media:
          payload.media?.map((entry) => ({
            type: entry.type,
            position: entry.position,
          })) || [],
        links: payload.links?.map((entry) => entry.url) || [],
        capturedComments: payload.comments?.capturedCount,
        reportedComments: payload.comments?.reportedCount,
        truncated: payload.comments?.truncated,
        issues: payload.processing?.issues?.map((issue) => issue.code) || [],
        extractorVersion: payload.processing?.processorVersion,
      }),
    );
  } catch (error) {
    console.log(
      JSON.stringify({
        sourceUrl,
        status: 'network_error',
        code: error?.code || 'FETCH_FAILED',
      }),
    );
  }
}
