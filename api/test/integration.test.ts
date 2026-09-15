import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import test, { after, before } from 'node:test';
import { buildApp } from '../src/app.js';
import { createDatabase, type Database } from '../src/db.js';
import type { FastifyInstance } from 'fastify';
import { processOneWebLink } from '../src/web/worker.js';
import { createFromLink } from '../src/saved-items/from-link.js';
import { processOneSocialItem } from '../src/social/worker.js';

const url = process.env.TEST_DATABASE_URL;
const integration = url ? test : test.skip;
const token = 'a'.repeat(32);
let db: Database; let app: FastifyInstance; let transcriptionApp: FastifyInstance; let mediaRoot: string;

before(async () => {
  if (!url) return;
  db = createDatabase(url);
  await db.query('DROP FUNCTION IF EXISTS sync_saved_item_tags(), sync_saved_item_archive() CASCADE');
  await db.query('DROP TABLE IF EXISTS raw_extractions, media_download_jobs, idempotency_keys, saved_item_tags, saved_items, tags, lists, schema_migrations CASCADE');
  await db.query(await readFile(new URL('../migrations/001_initial.sql', import.meta.url), 'utf8'));
  await db.query(await readFile(new URL('../migrations/002_raw_extractions.sql', import.meta.url), 'utf8'));
  await db.query(await readFile(new URL('../migrations/010_mcp_archive.sql', import.meta.url), 'utf8'));
  const legacy = await db.query(`INSERT INTO saved_items (item_type, process_status, annotation, payload, tags, archived_at)
    VALUES ('note', 'complete', 'Legacy note', '{"schemaVersion":1}'::jsonb, ARRAY['Legacy'], now()) RETURNING id`);
  await db.query(await readFile(new URL('../migrations/011_lists_and_tags.sql', import.meta.url), 'utf8'));
  await db.query(await readFile(new URL('../migrations/012_video_download.sql', import.meta.url), 'utf8'));
  const backfill = await db.query(`SELECT s.list_id, t.name FROM saved_items s
    JOIN saved_item_tags sit ON sit.saved_item_id = s.id JOIN tags t ON t.id = sit.tag_id WHERE s.id = $1`, [legacy.rows[0]!.id]);
  assert.equal(String(backfill.rows[0]?.list_id), '4');
  assert.equal(backfill.rows[0]?.name, 'Legacy');
  await db.query('DELETE FROM saved_items WHERE id = $1', [legacy.rows[0]!.id]);
  mediaRoot = await mkdtemp(join(tmpdir(), 'saved-media-'));
  app = await buildApp({ config: { host: '127.0.0.1', port: 3000, databaseUrl: url, apiToken: token, mediaRoot, maxImageBytes: 1024, maxVideoBytes: 1024, mediaDownloadConcurrency: 1 }, db, logger: false });
  transcriptionApp = await buildApp({
    config: { host: '127.0.0.1', port: 3000, databaseUrl: url, apiToken: token, groqApiKey: 'server-secret', mediaRoot, maxImageBytes: 1024, maxVideoBytes: 1024, mediaDownloadConcurrency: 1 },
    db, logger: false,
    fetcher: async (_input, init) => {
      assert.equal((init?.headers as Record<string, string>).authorization, 'Bearer server-secret');
      assert.equal((init?.body as FormData).get('model'), 'whisper-large-v3-turbo');
      return new Response(JSON.stringify({ text: '  hello world  ' }), { status: 200, headers: { 'content-type': 'application/json' } });
    },
  });
});
after(async () => { if (app) await app.close(); if (transcriptionApp) await transcriptionApp.close(); if (db) await db.end(); if (mediaRoot) await rm(mediaRoot, { recursive: true, force: true }); });

test('health is public and reveals no configuration', async () => {
  if (!url) return;
  const response = await app.inject({ method: 'GET', url: '/health' });
  assert.equal(response.statusCode, 200); assert.deepEqual(response.json(), { status: 'ok' });
});

integration('requires authentication and uses stable errors', async () => {
  const response = await app.inject({ method: 'GET', url: '/v1/saved-items' });
  assert.equal(response.statusCode, 401); assert.deepEqual(response.json(), { error: { code: 'UNAUTHORIZED', message: 'A valid bearer token is required' } });
});

integration('creates lists, moves items, finds tags, and filters with OR semantics', async () => {
  const headers = { authorization: `Bearer ${token}` };
  const createdList = await app.inject({ method: 'POST', url: '/v1/lists', headers, payload: { name: 'Projects' } });
  assert.equal(createdList.statusCode, 201, createdList.body);
  const listId = createdList.json().list.id;
  const create = async (suffix: string, tags: string[], itemListId = '1') => {
    const result = await app.inject({ method: 'POST', url: '/v1/saved-items',
      headers: { ...headers, 'idempotency-key': `collections-${suffix}` },
      payload: { itemType: 'note', annotation: suffix, tags, listId: itemListId, payload: { schemaVersion: 1 } } });
    assert.equal(result.statusCode, 201, result.body);
    return result.json().item.id as string;
  };
  const first = await create('first', ['Alpha'], listId);
  const second = await create('second', ['Beta']);
  try {
    const list = await app.inject({ method: 'GET', url: `/v1/saved-items?listId=${listId}`, headers });
    assert.deepEqual(list.json().items.map((item: { id: string }) => item.id), [first]);
    const tags = await app.inject({ method: 'GET', url: '/v1/tags?query=al', headers });
    assert.equal(tags.json().tags[0].name, 'Alpha');
    assert.equal(tags.json().tags[0].itemCount, 1);
    const ids = (await db.query('SELECT id FROM tags WHERE name = ANY($1::text[]) ORDER BY id', [['Alpha', 'Beta']])).rows.map((row) => row.id);
    const filtered = await app.inject({ method: 'GET', url: `/v1/saved-items?tagIds=${ids.join(',')}`, headers });
    assert.deepEqual(new Set(filtered.json().items.map((item: { id: string }) => item.id)), new Set([first, second]));
    const moved = await app.inject({ method: 'PATCH', url: `/v1/saved-items/${second}`, headers, payload: { listId } });
    assert.equal(moved.statusCode, 200, moved.body);
    assert.equal(moved.json().item.listId, listId);
    const firstPage = await app.inject({ method: 'GET', url: '/v1/saved-items?includeArchived=true&limit=1', headers });
    assert.ok(firstPage.json().nextCursor);
    const secondPage = await app.inject({ method: 'GET', url: `/v1/saved-items?includeArchived=true&limit=1&cursor=${encodeURIComponent(firstPage.json().nextCursor)}`, headers });
    assert.notEqual(firstPage.json().items[0].id, secondPage.json().items[0].id);
    const archived = await app.inject({ method: 'PATCH', url: `/v1/saved-items/${first}`, headers, payload: { listId: '4' } });
    assert.equal(archived.json().item.archived, true);
    const archiveList = await app.inject({ method: 'GET', url: '/v1/saved-items?listId=4', headers });
    assert.deepEqual(archiveList.json().items.map((item: { id: string }) => item.id), [first]);
    const deleted = await app.inject({ method: 'DELETE', url: `/v1/lists/${listId}`, headers });
    assert.equal(deleted.statusCode, 204, deleted.body);
    const rehomed = await app.inject({ method: 'GET', url: `/v1/saved-items/${second}`, headers });
    assert.equal(rehomed.json().item.listId, '1');
    const protectedList = await app.inject({ method: 'DELETE', url: '/v1/lists/1', headers });
    assert.equal(protectedList.statusCode, 409);
  } finally {
    await db.query('DELETE FROM saved_items WHERE id = ANY($1::bigint[])', [[first, second]]);
  }
});

integration('keeps old-style writes compatible with list and tag relations', async () => {
  const inserted = await db.query(`INSERT INTO saved_items (item_type, process_status, annotation, payload, tags)
    VALUES ('note', 'complete', 'Old client', '{"schemaVersion":1}'::jsonb, ARRAY['Old tag']) RETURNING id, list_id`);
  const itemId = inserted.rows[0]!.id;
  try {
    assert.equal(String(inserted.rows[0]!.list_id), '1');
    const archived = await db.query('UPDATE saved_items SET archived_at = now() WHERE id = $1 RETURNING list_id', [itemId]);
    assert.equal(String(archived.rows[0]!.list_id), '4');
    await db.query("UPDATE saved_items SET tags = ARRAY['New tag'] WHERE id = $1", [itemId]);
    const tags = await db.query(`SELECT t.name FROM saved_item_tags sit JOIN tags t ON t.id = sit.tag_id
      WHERE sit.saved_item_id = $1`, [itemId]);
    assert.deepEqual(tags.rows.map((row) => row.name), ['New tag']);
  } finally { await db.query('DELETE FROM saved_items WHERE id = $1', [itemId]); }
});

integration('classifies social and generic links for background capture', async () => {
  const validate = async (url: string) => ({ url: new URL(url), addresses: [] });
  const social = await createFromLink(db, { url: 'https://www.instagram.com/p/CxExample/',
    annotation: 'Save this', tags: ['social'], idempotencyKey: 'from-link-social-1' }, validate);
  const replay = await createFromLink(db, { url: 'https://www.instagram.com/p/CxExample/',
    annotation: 'Save this', tags: ['social'], idempotencyKey: 'from-link-social-1' }, validate);
  const generic = await createFromLink(db, { url: 'https://example.com/article',
    idempotencyKey: 'from-link-generic-1' }, validate);
  const routed = await app.inject({ method: 'POST', url: '/v1/saved-items/from-link',
    headers: { authorization: `Bearer ${token}`, 'idempotency-key': 'from-link-route-1' },
    payload: { url: 'https://1.1.1.1/article' } });
  try {
    assert.equal(social.item.itemType, 'social');
    assert.equal(social.item.platform, 'instagram');
    assert.equal(social.item.processStatus, 'pending');
    assert.deepEqual(social.item.payload.processing?.methods, ['social-capture']);
    assert.equal(replay.created, false);
    assert.equal(replay.item.id, social.item.id);
    assert.equal(generic.item.itemType, 'link');
    assert.equal(generic.item.processStatus, 'pending');
    assert.equal(routed.statusCode, 201);
    assert.equal(routed.json().item.processStatus, 'pending');
    const html = '<script type="application/json">' + JSON.stringify({ data: { post: {
      code: 'CxExample', caption: { text: 'Captured by the social worker' },
      user: { username: 'creator', full_name: 'Creator' },
    } } }) + '</script>';
    assert.equal(await processOneSocialItem(db, { fetchImpl: async () => new Response(html,
      { headers: { 'content-type': 'text/html' } }) }), true);
    const processed = await db.query('SELECT process_status, payload FROM saved_items WHERE id = $1', [social.item.id]);
    const row = processed.rows[0]!;
    assert.ok(['complete', 'partial'].includes(row.process_status));
    assert.equal(row.payload.content.title, 'Captured by the social worker');
    assert.deepEqual(row.payload.processing.methods, ['social-capture']);
  } finally {
    await db.query('DELETE FROM saved_items WHERE id = ANY($1::bigint[])',
      [[social.item.id, generic.item.id, ...(routed.statusCode === 201 ? [routed.json().item.id] : [])]]);
  }
});

integration('publishes remote MCP OAuth metadata and challenges missing tokens', async () => {
  const oauthApp = await buildApp({ config: { host: '127.0.0.1', port: 3000, databaseUrl: url!, apiToken: token,
    mediaRoot, maxImageBytes: 1024, maxVideoBytes: 1024, mediaDownloadConcurrency: 1,
    mcpOAuth: { issuer: 'https://auth.example.test', resource: 'https://notes.example.test/mcp',
      jwksUri: 'https://auth.example.test/jwks', ownerSub: 'owner-1' } }, db, logger: false });
  try {
    const metadata = await oauthApp.inject({ method: 'GET', url: '/.well-known/oauth-protected-resource' });
    assert.equal(metadata.statusCode, 200);
    assert.equal(metadata.json().resource, 'https://notes.example.test/mcp');
    const unauthorized = await oauthApp.inject({ method: 'POST', url: '/mcp', payload: {} });
    assert.equal(unauthorized.statusCode, 401);
    assert.match(unauthorized.headers['www-authenticate'] as string, /oauth-protected-resource/);
  } finally { await oauthApp.close(); }
});

integration('creates, replays idempotently, lists, patches, refreshes, and deletes', async () => {
  const headers = { authorization: `Bearer ${token}`, 'idempotency-key': 'action-1' };
  const body = { itemType: 'note', processStatus: 'failed', annotation: 'hello', payload: { schemaVersion: 1, processing: { processorVersion: 1, attempts: 0, issues: [] } }, tags: ['one'] };
  const created = await app.inject({ method: 'POST', url: '/v1/saved-items', headers, payload: body });
  assert.equal(created.statusCode, 201); const item = created.json().item; assert.equal(item.annotation, 'hello');
  const replay = await app.inject({ method: 'POST', url: '/v1/saved-items', headers, payload: body });
  assert.equal(replay.statusCode, 200); assert.equal(replay.json().item.id, item.id);
  const conflict = await app.inject({ method: 'POST', url: '/v1/saved-items', headers, payload: { ...body, annotation: 'different' } });
  assert.equal(conflict.statusCode, 409); assert.equal(conflict.json().error.code, 'IDEMPOTENCY_KEY_REUSED');
  const list = await app.inject({ method: 'GET', url: '/v1/saved-items', headers });
  assert.equal(list.json().items.length, 1);
  const patched = await app.inject({ method: 'PATCH', url: `/v1/saved-items/${item.id}`, headers, payload: { annotation: 'edited', tags: ['two'] } });
  assert.equal(patched.statusCode, 200, patched.body); assert.equal(patched.json().item.annotation, 'edited');
  const retried = await app.inject({ method: 'POST', url: `/v1/saved-items/${item.id}/process/retry`, headers });
  assert.equal(retried.statusCode, 200, retried.body); assert.equal(retried.json().item.processStatus, 'pending');
  const retryAgain = await app.inject({ method: 'POST', url: `/v1/saved-items/${item.id}/process/retry`, headers });
  assert.equal(retryAgain.statusCode, 409);
  const completeLink = await app.inject({ method: 'POST', url: '/v1/saved-items', headers: { ...headers, 'idempotency-key': 'action-2' },
    payload: { itemType: 'link', sourceUrl: 'https://example.com/story', processStatus: 'complete', payload: { schemaVersion: 1 } } });
  assert.equal(completeLink.statusCode, 201, completeLink.body);
  const refreshed = await app.inject({ method: 'POST', url: `/v1/saved-items/${completeLink.json().item.id}/process/retry`, headers });
  assert.equal(refreshed.statusCode, 200, refreshed.body); assert.equal(refreshed.json().item.processStatus, 'pending');
  await app.inject({ method: 'DELETE', url: `/v1/saved-items/${completeLink.json().item.id}`, headers });
  const removed = await app.inject({ method: 'DELETE', url: `/v1/saved-items/${item.id}`, headers });
  assert.equal(removed.statusCode, 204);
  const missing = await app.inject({ method: 'DELETE', url: `/v1/saved-items/${item.id}`, headers });
  assert.equal(missing.statusCode, 404);
});

integration('rejects invalid payloads and unsupported contract versions', async () => {
  const headers = { authorization: `Bearer ${token}`, 'idempotency-key': 'invalid-1' };
  const unknown = await app.inject({ method: 'POST', url: '/v1/saved-items', headers, payload: { itemType: 'note', payload: { schemaVersion: 1, providerBlob: {} } } });
  assert.equal(unknown.statusCode, 400);
  const version = await app.inject({ method: 'POST', url: '/v1/saved-items', headers: { ...headers, 'idempotency-key': 'invalid-2' }, payload: { itemType: 'note', payload: { schemaVersion: 2 } } });
  assert.equal(version.statusCode, 409);
});

integration('generic link saves first, extracts later, and preserves annotation and source URL', async () => {
  const sourceUrl = 'https://example.com/start?utm_source=share';
  const headers = { authorization: `Bearer ${token}`, 'idempotency-key': 'generic-link-1' };
  const created = await app.inject({ method: 'POST', url: '/v1/saved-items', headers,
    payload: { itemType: 'link', platform: null, sourceUrl, canonicalUrl: null, processStatus: 'pending', annotation: 'My note', payload: { schemaVersion: 1 }, tags: ['read'] } });
  assert.equal(created.statusCode, 201, created.body);
  const id = created.json().item.id;
  assert.equal(created.json().item.payload.content, undefined);
  const edited = await app.inject({ method: 'PATCH', url: `/v1/saved-items/${id}`, headers, payload: { annotation: 'Updated note' } });
  assert.equal(edited.statusCode, 200, edited.body);
  assert.equal(await processOneWebLink(db, async () => ({
    finalUrl: 'https://example.com/final', contentType: 'text/html', status: 200,
    body: Buffer.from('<html><head><title>Example article</title><link rel="canonical" href="/clean"></head><body><article><p>Readable body</p></article></body></html>'), bytes: 150,
  })), true);
  const result = await app.inject({ method: 'GET', url: '/v1/saved-items', headers });
  const item = result.json().items.find((entry: { id: string }) => entry.id === id);
  assert.equal(item.sourceUrl, sourceUrl);
  assert.equal(item.canonicalUrl, 'https://example.com/clean');
  assert.equal(item.platform, null);
  assert.equal(item.annotation, 'Updated note');
  assert.deepEqual(item.tags, ['read']);
  assert.equal(item.processStatus, 'complete');
  assert.equal(item.payload.content.title, 'Example article');
  assert.match(item.payload.content.text, /Readable body/);
  const replay = await app.inject({ method: 'POST', url: '/v1/saved-items', headers,
    payload: { itemType: 'link', platform: null, sourceUrl, canonicalUrl: null, processStatus: 'pending', annotation: 'My note', payload: { schemaVersion: 1 }, tags: ['read'] } });
  assert.equal(replay.statusCode, 200);
  assert.equal(replay.json().item.id, id);
});

integration('persists personal images without replacing captured link media', async () => {
  const headers = { authorization: `Bearer ${token}`, 'idempotency-key': 'link-personal-images-1' };
  const sourceMedia = { id: 'source-1', type: 'image', sourceUrl: 'https://example.com/cover.jpg', position: 0 };
  const ownMedia = { id: 'own-1', type: 'image', storagePath: 'sha256/aa/own.jpg', position: 0 };
  const created = await app.inject({ method: 'POST', url: '/v1/saved-items', headers, payload: {
    itemType: 'link', sourceUrl: 'https://example.com/story', processStatus: 'complete',
    payload: { schemaVersion: 1, content: { title: 'Captured title' }, media: [sourceMedia] },
  } });
  assert.equal(created.statusCode, 201, created.body);
  const id = created.json().item.id;
  const patched = await app.inject({ method: 'PATCH', url: `/v1/saved-items/${id}`, headers, payload: {
    annotation: 'My note', payload: { schemaVersion: 1, annotationMedia: [ownMedia] },
  } });
  assert.equal(patched.statusCode, 200, patched.body);
  const detail = await app.inject({ method: 'GET', url: `/v1/saved-items/${id}`, headers });
  assert.equal(detail.statusCode, 200, detail.body);
  const item = detail.json().item;
  assert.equal(item.annotation, 'My note');
  assert.equal(item.payload.content.title, 'Captured title');
  assert.deepEqual(item.payload.media, [sourceMedia]);
  assert.deepEqual(item.payload.annotationMedia, [ownMedia]);
});

integration('syncs social text notes and their optional images', async () => {
  const headers = { authorization: `Bearer ${token}` };
  const created = await app.inject({ method: 'POST', url: '/v1/saved-items',
    headers: { ...headers, 'idempotency-key': 'social-annotation-images-1' }, payload: {
    itemType: 'social', platform: 'instagram', sourceUrl: 'https://www.instagram.com/p/note-test/',
    processStatus: 'complete', payload: { schemaVersion: 1, content: { text: 'Post text' } },
  } });
  assert.equal(created.statusCode, 201, created.body);
  const id = created.json().item.id;
  const textOnly = await app.inject({ method: 'PATCH', url: `/v1/saved-items/${id}`, headers,
    payload: { annotation: 'My text-only note', payload: { schemaVersion: 1, annotationMedia: [] } } });
  assert.equal(textOnly.statusCode, 200, textOnly.body);
  assert.equal(textOnly.json().item.annotation, 'My text-only note');
  assert.equal(textOnly.json().item.payload.content.text, 'Post text');

  const ownImage = { id: 'own-1', type: 'image', storagePath: 'sha256/aa/own.jpg', position: 0 };
  const withImage = await app.inject({ method: 'PATCH', url: `/v1/saved-items/${id}`, headers,
    payload: { payload: { schemaVersion: 1, annotationMedia: [ownImage] } } });
  assert.equal(withImage.statusCode, 200, withImage.body);
  assert.deepEqual(withImage.json().item.payload.annotationMedia, [ownImage]);
  assert.equal(withImage.json().item.payload.content.text, 'Post text');

  const cleared = await app.inject({ method: 'PATCH', url: `/v1/saved-items/${id}`, headers,
    payload: { payload: { schemaVersion: 1, annotationMedia: [] } } });
  assert.equal(cleared.statusCode, 200, cleared.body);
  assert.deepEqual(cleared.json().item.payload.annotationMedia, []);
});

integration('stores raw platform JSON separately and keeps retries idempotent', async () => {
  const headers = { authorization: `Bearer ${token}`, 'idempotency-key': 'raw-social-1' };
  const sourceUrl = 'https://www.youtube.com/watch?v=2Xiljy4xzbc';
  const rawExtraction = {
    captureId: 'youtube-attempt-1', platform: 'youtube', sourceUrl,
    extractor: { name: 'youtube', version: 1 },
    data: { sources: { publicPagePlayer: { videoDetails: { title: 'Example video' } } } },
    capturedAt: '2026-09-12T10:00:00.000Z',
  };
  const body = { itemType: 'social', platform: 'youtube', sourceUrl, processStatus: 'complete', payload: { schemaVersion: 1, content: { text: 'Example video' } }, rawExtraction };
  const created = await app.inject({ method: 'POST', url: '/v1/saved-items', headers, payload: body });
  assert.equal(created.statusCode, 201, created.body);
  const id = created.json().item.id;
  assert.equal(created.json().item.rawExtraction, undefined);
  const replay = await app.inject({ method: 'POST', url: '/v1/saved-items', headers, payload: body });
  assert.equal(replay.statusCode, 200);
  const url = `/v1/saved-items/${id}/raw-extractions`;
  const first = await app.inject({ method: 'GET', url, headers });
  assert.equal(first.statusCode, 200);
  assert.equal(first.json().extractions.length, 1);
  assert.deepEqual(first.json().extractions[0].data, rawExtraction.data);
  const second = { ...rawExtraction, captureId: 'youtube-attempt-2', data: { sources: { publicPagePlayer: { videoDetails: { title: 'Updated video' } } } } };
  const patch = await app.inject({ method: 'PATCH', url: `/v1/saved-items/${id}`, headers, payload: { payload: { schemaVersion: 1, content: { text: 'Updated video' } }, rawExtraction: second } });
  assert.equal(patch.statusCode, 200, patch.body);
  await app.inject({ method: 'PATCH', url: `/v1/saved-items/${id}`, headers, payload: { payload: { schemaVersion: 1, content: { text: 'Updated video' } }, rawExtraction: second } });
  const after = await app.inject({ method: 'GET', url, headers });
  assert.equal(after.json().extractions.length, 2);
  assert.equal(after.json().extractions[0].data.sources.publicPagePlayer.videoDetails.title, 'Updated video');
  const invalid = await app.inject({ method: 'PATCH', url: `/v1/saved-items/${id}`, headers, payload: { annotation: 'bad', rawExtraction: { ...second, platform: 'instagram', captureId: 'bad' } } });
  assert.equal(invalid.statusCode, 400);
  assert.equal((await app.inject({ method: 'GET', url: `/v1/saved-items`, headers })).json().items[0].annotation, '');
  await app.inject({ method: 'DELETE', url: `/v1/saved-items/${id}`, headers });
  assert.equal((await app.inject({ method: 'GET', url, headers })).json().extractions.length, 0);
});

integration('accepts inspectable raw examples for every integrated platform', async () => {
  const examples = JSON.parse(await readFile(new URL('./fixtures/raw-extractions.json', import.meta.url), 'utf8'));
  for (const [index, example] of examples.entries()) {
    const headers = { authorization: `Bearer ${token}`, 'idempotency-key': `platform-example-${index}` };
    const created = await app.inject({ method: 'POST', url: '/v1/saved-items', headers, payload: {
      itemType: 'social', platform: example.platform, sourceUrl: example.sourceUrl,
      processStatus: 'complete', payload: { schemaVersion: 1 },
      rawExtraction: { ...example, captureId: `example-${index}`, capturedAt: '2026-09-12T10:00:00.000Z' },
    } });
    assert.equal(created.statusCode, 201, `${example.platform}: ${created.body}`);
    const raw = await app.inject({ method: 'GET', url: `/v1/saved-items/${created.json().item.id}/raw-extractions`, headers });
    assert.deepEqual(raw.json().extractions[0].data, example.data);
    assert.equal(raw.json().extractions[0].platform, example.platform);
  }
});

integration('serves only authenticated files inside MEDIA_ROOT', async () => {
  const folder = join(mediaRoot, 'sha256', 'aa'); await mkdir(folder, { recursive: true }); await writeFile(join(folder, 'aabb.jpg'), 'image');
  const ok = await app.inject({ method: 'GET', url: '/v1/files/sha256/aa/aabb.jpg', headers: { authorization: `Bearer ${token}` } });
  assert.equal(ok.statusCode, 200, ok.body); assert.equal(ok.headers.etag, '"sha256-aabb"');
  const traversal = await app.inject({ method: 'GET', url: '/v1/files/%2e%2e%2fetc%2fpasswd', headers: { authorization: `Bearer ${token}` } });
  assert.ok([400, 404].includes(traversal.statusCode));
  const unauthorized = await app.inject({ method: 'GET', url: '/v1/files/sha256/aa/aabb.jpg' }); assert.equal(unauthorized.statusCode, 401);
});

integration('queues and reports an on-demand saved video download', async () => {
  const headers = { authorization: `Bearer ${token}` };
  const created = await app.inject({
    method: 'POST', url: '/v1/saved-items',
    headers: { ...headers, 'idempotency-key': 'video-download-1' },
    payload: {
      itemType: 'social', platform: 'instagram', sourceUrl: 'https://www.instagram.com/p/example/',
      processStatus: 'complete', payload: { schemaVersion: 1, media: [
        { id: 'video-1', type: 'video', sourceUrl: 'https://cdn.example.com/video.mp4', position: 0 },
      ] },
    },
  });
  assert.equal(created.statusCode, 201, created.body);
  const id = created.json().item.id;
  const queued = await app.inject({ method: 'POST', url: `/v1/saved-items/${id}/media/video-1/download`, headers });
  assert.equal(queued.statusCode, 202, queued.body);
  assert.equal(queued.json().download.status, 'pending');
  const job = await db.query("SELECT role, field_path, source_url FROM media_download_jobs WHERE saved_item_id = $1 AND role = 'video'", [id]);
  assert.deepEqual(job.rows[0], { role: 'video', field_path: 'media.0.storagePath', source_url: 'https://cdn.example.com/video.mp4' });
  const pending = await app.inject({ method: 'GET', url: `/v1/saved-items/${id}/media/video-1/download`, headers });
  assert.equal(pending.json().download.status, 'pending');
  await db.query("UPDATE saved_items SET payload = jsonb_set(payload, '{media,0,storagePath}', to_jsonb('sha256/aa/video.mp4'::text), true) WHERE id = $1", [id]);
  const complete = await app.inject({ method: 'GET', url: `/v1/saved-items/${id}/media/video-1/download`, headers });
  assert.deepEqual(complete.json().download, { status: 'complete', storagePath: 'sha256/aa/video.mp4' });
  await app.inject({ method: 'DELETE', url: `/v1/saved-items/${id}`, headers });
});

integration('creates and queues a video entry for an existing YouTube Short', async () => {
  const headers = { authorization: `Bearer ${token}` };
  const sourceUrl = 'https://www.youtube.com/shorts/video123';
  const created = await app.inject({
    method: 'POST', url: '/v1/saved-items',
    headers: { ...headers, 'idempotency-key': 'youtube-video-download-1' },
    payload: {
      itemType: 'social', platform: 'youtube', sourceUrl,
      processStatus: 'complete', payload: { schemaVersion: 1, media: [
        { id: 'thumbnail-1', type: 'thumbnail', sourceUrl: 'https://i.ytimg.com/example.jpg', position: 0 },
      ] },
    },
  });
  assert.equal(created.statusCode, 201, created.body);
  const id = created.json().item.id;
  const queued = await app.inject({ method: 'POST', url: `/v1/saved-items/${id}/media/youtube-video/download`, headers });
  assert.equal(queued.statusCode, 202, queued.body);
  const item = await db.query("SELECT payload FROM saved_items WHERE id = $1", [id]);
  assert.equal(item.rows[0]!.payload.media[1]!.id, 'youtube-video');
  assert.equal(item.rows[0]!.payload.media[1]!.type, 'video');
  const job = await db.query("SELECT role, field_path, source_url FROM media_download_jobs WHERE saved_item_id = $1 AND role = 'video'", [id]);
  assert.deepEqual(job.rows[0], { role: 'video', field_path: 'media.1.storagePath', source_url: sourceUrl });
  await app.inject({ method: 'DELETE', url: `/v1/saved-items/${id}`, headers });
});

integration('returns stable transcription unavailable error without a server key', async () => {
  const response = await app.inject({ method: 'POST', url: '/v1/transcriptions', headers: { authorization: `Bearer ${token}` } });
  assert.equal(response.statusCode, 503); assert.equal(response.json().error.code, 'TRANSCRIPTION_UNAVAILABLE');
});

integration('forwards one valid multipart audio file and trims the transcript', async () => {
  const boundary = 'test-boundary';
  const payload = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="clip.m4a"\r\nContent-Type: audio/mp4\r\n\r\nabc\r\n--${boundary}--\r\n`);
  const response = await transcriptionApp.inject({
    method: 'POST', url: '/v1/transcriptions',
    headers: { authorization: `Bearer ${token}`, 'content-type': `multipart/form-data; boundary=${boundary}` }, payload,
  });
  assert.equal(response.statusCode, 200, response.body); assert.deepEqual(response.json(), { text: 'hello world' });
});
