/* global AbortSignal, URL, console, fetch, process */
import { readFile } from 'node:fs/promises';

const corpus = JSON.parse(await readFile(new URL('./live-link-100.json', import.meta.url), 'utf8'));
const token = process.env.API_TOKEN;
const apiUrl = process.env.API_URL || 'http://127.0.0.1:3107';
const mode = process.argv[2] || 'status';
if (!token) throw new Error('API_TOKEN is required');

async function request(method, path, body, key) {
  const response = await fetch(new URL(path, apiUrl), {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(key ? { 'idempotency-key': key } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(20_000),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(`${method} ${path}: HTTP ${response.status} ${result.code || 'UNKNOWN'}`);
  return result;
}

if (mode === 'save') {
  for (const [index, entry] of corpus.entries()) {
    await request('POST', '/v1/saved-items', {
      itemType: 'link', platform: null, sourceUrl: entry.url, canonicalUrl: null, platformItemId: null,
      processStatus: 'pending', annotation: `100-link QA: ${entry.source}`, payload: { schemaVersion: 1 },
      tags: ['generic-link-100', `qa-${entry.category}`],
    }, `generic-link-100-v1-${String(index + 1).padStart(3, '0')}`);
  }
  console.log(`Saved ${corpus.length} idempotent links`);
} else if (mode === 'retry') {
  const { items } = await request('GET', '/v1/saved-items');
  const selected = process.argv[3] ? Number(process.argv[3]) : null;
  let retried = 0;
  for (const [index, entry] of corpus.entries()) {
    if (selected !== null && index + 1 !== selected) continue;
    const item = items.find((candidate) => candidate.sourceUrl === entry.url && candidate.tags.includes('generic-link-100'));
    if (item && ['partial', 'failed'].includes(item.processStatus)) {
      await request('POST', `/v1/saved-items/${item.id}/process/retry`);
      retried += 1;
    }
  }
  console.log(`Retried ${retried} links`);
} else if (mode === 'status') {
  const { items } = await request('GET', '/v1/saved-items');
  const rows = corpus.map((entry, index) => {
    const item = items.find((candidate) => candidate.sourceUrl === entry.url && candidate.tags.includes('generic-link-100'));
    return {
      number: index + 1, ...entry, id: item?.id || null, status: item?.processStatus || 'missing',
      title: item?.payload.content?.title || '', description: item?.payload.content?.description || '',
      bodyChars: item?.payload.content?.text?.length || 0,
      mediaCount: item?.payload.media?.length || 0,
      issues: (item?.payload.processing?.issues || []).map(({ code }) => code),
    };
  });
  console.log(JSON.stringify(rows, null, 2));
} else {
  throw new Error(`Unknown mode: ${mode}`);
}
