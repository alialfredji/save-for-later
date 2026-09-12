/* global process, URL, console */
import { createHash } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';

import { buildManualCapture, runCaptureEnrichment } from '../../mobile/lib/capture/pipeline.mjs';
import { normalizeSavedItem, writableSavedItem } from '../../mobile/lib/saved-item.mjs';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db.js';

if (!process.argv.includes('--write'))
  throw new Error('Pass --write to save documented links in DATABASE_URL');
if (!process.env.DATABASE_URL)
  throw new Error('DATABASE_URL is required');

const headings = {
  linkedin: 'linkedin',
  'threads by instagram': 'threads',
  youtube: 'youtube',
  instagram: 'instagram',
  'twitter / x': 'twitter',
  tiktok: 'tiktok',
};
const doc = await readFile(new URL('../../docs/links.md', import.meta.url), 'utf8');
const only = process.argv.find((argument) => argument.startsWith('--only='))?.slice(7);
let platform = null;
const links = new Map();
for (const line of doc.split(/\r?\n/)) {
  if (line.startsWith('# ')) {
    platform = headings[line.slice(2).trim().toLowerCase()] || null;
    continue;
  }
  if (!platform) continue;
  const url = line.match(/https?:\/\/\S+/)?.[0];
  if (url && (!only || url.includes(only))) links.set(url, platform);
}

const token = 'a'.repeat(32);
const headers = { authorization: `Bearer ${token}` };
const db = createDatabase(process.env.DATABASE_URL);
await mkdir('/tmp/raw-links-capture', { recursive: true });
const app = await buildApp({
  config: {
    host: '127.0.0.1', port: 3000, databaseUrl: process.env.DATABASE_URL,
    apiToken: token, mediaRoot: '/tmp/raw-links-capture',
    maxImageBytes: 20 * 1024 * 1024, mediaDownloadConcurrency: 1,
  },
  db,
  logger: false,
});

let withRaw = 0;
let enriched = 0;
let failed = 0;
try {
  for (const [url, platform] of links) {
    let id = null;
    try {
      const capture = buildManualCapture(url);
      if (!capture) throw new Error('No capture adapter accepts this URL');
      const initial = normalizeSavedItem({
        payload: capture, tags: ['docs-links-raw-audit'],
      });
      const existing = await db.query(
        "SELECT id FROM saved_items WHERE source_url = $1 AND 'docs-links-raw-audit' = ANY(tags) ORDER BY id DESC LIMIT 1",
        [url],
      );
      if (existing.rows[0]) {
        id = String(existing.rows[0].id);
      } else {
        const key = `docs-links-raw-${createHash('sha256').update(url).digest('hex')}`;
        const created = await app.inject({
          method: 'POST', url: '/v1/saved-items',
          headers: { ...headers, 'idempotency-key': key },
          payload: writableSavedItem(initial),
        });
        if (created.statusCode !== 201 && created.statusCode !== 200)
          throw new Error(`Create failed (${created.statusCode}): ${created.json().error?.message}`);
        id = created.json().item.id;
      }
      const item = { ...initial, id };
      const updateItem = async (current, changes) => {
        const next = normalizeSavedItem({ ...current, ...changes });
        const response = await app.inject({
          method: 'PATCH', url: `/v1/saved-items/${id}`,
          headers, payload: writableSavedItem(next),
        });
        if (response.statusCode !== 200)
          throw new Error(`Update failed (${response.statusCode}): ${response.json().error?.message}`);
        return { ...next, ...response.json().item };
      };
      await runCaptureEnrichment(item, updateItem);
      const stored = await db.query(
        'SELECT count(*)::int AS count FROM raw_extractions WHERE saved_item_id = $1', [id],
      );
      if (!stored.rows[0]?.count) throw new Error('No raw extraction was stored');
      withRaw += 1;
      enriched += 1;
      console.log(JSON.stringify({ platform, url, id, status: 'stored', rawCount: stored.rows[0].count }));
    } catch (error) {
      failed += 1;
      const stored = id
        ? await db.query('SELECT count(*)::int AS count FROM raw_extractions WHERE saved_item_id = $1', [id])
        : null;
      const rawCount = stored?.rows[0]?.count || 0;
      if (rawCount) withRaw += 1;
      console.log(JSON.stringify({ platform, url, id, status: rawCount ? 'stored_failure' : 'failed', rawCount, error: error.message }));
    }
  }
} finally {
  await app.close();
  await db.end();
}
console.log(JSON.stringify({ total: links.size, withRaw, enriched, failed }));
if (withRaw !== links.size) process.exitCode = 1;
