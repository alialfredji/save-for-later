/* global AbortSignal, URL, console, fetch, process, setTimeout */
// Non-CI acceptance corpus. Saves persistent, idempotent examples in the configured API database.
const apiUrl = process.env.API_URL ?? 'http://127.0.0.1:3000';
const token = process.env.API_TOKEN;
if (!token) throw new Error('API_TOKEN is required');

const corpus = [
  ['article', 'https://www.ietf.org/blog/email-service-transition-2026-09/'],
  ['article-docs', 'https://developer.mozilla.org/en-US/docs/Web/HTTP/Overview'],
  ['publication', 'https://www.ietf.org/blog/'],
  ['product', 'https://www.postgresql.org/'],
  ['hacker-news', 'https://news.ycombinator.com/item?id=8863'],
  ['static-site', 'https://www.ietf.org/'],
  ['javascript-heavy', 'https://app.notion.com/'],
  ['direct-image', 'https://www.ietf.org/media/images/ietf-logo-500-square-250x250.original.jpg'],
  ['redirect', 'https://www.ietf.org/rfc/rfc9110.html'],
  ['not-found', 'https://www.ietf.org/this-page-should-not-exist-billow-test'],
  ['login-wall', 'https://github.com/login'],
  ['pdf', 'https://www.rfc-editor.org/rfc/rfc9110.pdf'],
  ['plain-text', 'https://www.rfc-editor.org/rfc/rfc9110.txt'],
];

async function request(path, options = {}) {
  const response = await fetch(new URL(path, apiUrl), {
    ...options,
    headers: { authorization: `Bearer ${token}`, ...options.headers },
    signal: AbortSignal.timeout(15_000),
  });
  const body = await response.json();
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status} ${body.code ?? 'UNKNOWN'}`);
  return body;
}

const ids = new Map();
for (const [category, sourceUrl] of corpus) {
  const { item } = await request('/v1/saved-items', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'idempotency-key': `generic-link-live-v1-${category}`,
    },
    body: JSON.stringify({
      itemType: 'link',
      platform: null,
      sourceUrl,
      canonicalUrl: null,
      platformItemId: null,
      processStatus: 'pending',
      annotation: `Live link QA: ${category}`,
      payload: { schemaVersion: 1 },
      tags: ['generic-link-live-qa', `qa-${category}`],
    }),
  });
  ids.set(category, String(item.id));
  console.log(`${category}: saved item ${item.id}`);
}

let rows = [];
for (let attempt = 0; attempt < 60; attempt += 1) {
  const { items } = await request('/v1/saved-items');
  rows = corpus.map(([category]) => {
    const item = items.find((candidate) => String(candidate.id) === ids.get(category));
    if (!item) throw new Error(`Saved ${category} item not found`);
    return { category, item };
  });
  if (rows.every(({ item }) => !['pending', 'processing'].includes(item.processStatus))) break;
  await new Promise((resolve) => setTimeout(resolve, 2_000));
}

for (const { category, item } of rows) {
  const issues = (item.payload.processing?.issues ?? []).map(({ code }) => code).join(',') || '-';
  const title = item.payload.content?.title ?? '-';
  console.log(`${category}\t${item.id}\t${item.processStatus}\t${issues}\t${title}`);
}

if (rows.some(({ item }) => ['pending', 'processing'].includes(item.processStatus))) {
  throw new Error('Some items are still processing; rerun this script to inspect them');
}
