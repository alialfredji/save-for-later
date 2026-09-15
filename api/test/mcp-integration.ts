import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const url = new URL(`http://127.0.0.1:${process.env.PORT ?? 3190}/mcp`);
const token = process.env.MCP_DEV_TOKEN;
if (!token) throw new Error('MCP_DEV_TOKEN is required');

const unauthorized = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
assert.equal(unauthorized.status, 401);
const client = new Client({ name: 'mcp-integration', version: '1.0.0' });
await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
try {
  const tools = (await client.listTools()).tools.map(tool => tool.name);
  assert.deepEqual(tools.sort(), ['create_note', 'create_note_from_link', 'crop_image', 'get_note', 'get_note_image', 'get_raw_extractions',
    'list_note_lists', 'retry_note_processing', 'search_notes', 'set_note_archived', 'update_note', 'upload_note_image'].sort());
  assert.ok(!tools.includes('delete_note'));
  const call = async (name: string, args: Record<string, unknown>) => {
    const response = await client.callTool({ name, arguments: args });
    assert.ok(!response.isError, JSON.stringify(response.content));
    return JSON.parse(((response as { content: { text: string }[] }).content[0]!).text);
  };
  const image = await call('upload_note_image', { contentType: 'image/png',
    base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/2XcAAAAASUVORK5CYII=' });
  const cropped = await client.callTool({ name: 'crop_image', arguments: { mimeType: 'image/png',
    data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/2XcAAAAASUVORK5CYII=' } });
  assert.equal(cropped.isError, false);
  assert.equal((cropped.content as { type: string }[])[0]?.type, 'image');
  const lists = await call('list_note_lists', {});
  const readingList = lists.lists.find((list: { systemKey: string | null }) => list.systemKey === 'reading');
  assert.ok(readingList);
  const created = await call('create_note', { text: 'MCP integration note', images: [image.image.storagePath],
    tags: ['#Alpha', ' alpha ', 'Beta'], listId: readingList.id });
  assert.deepEqual(created.tags, ['Alpha', 'Beta']);
  assert.equal(created.listId, readingList.id);
  const id = created.id as string;
  const fetched = await call('get_note', { id });
  assert.equal(fetched.item.listId, readingList.id);
  assert.equal(fetched.item.payload.media[0].storagePath, image.image.storagePath);
  assert.equal(fetched.item.payload.media[0].type, 'image');
  const fetchedImage = await client.callTool({ name: 'get_note_image', arguments: { id, path: image.image.storagePath } });
  assert.equal(fetchedImage.isError, false);
  assert.deepEqual((fetchedImage.content as { type: string; mimeType?: string; data?: string }[])[0], {
    type: 'image', mimeType: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/2XcAAAAASUVORK5CYII=',
  });
  const imageOnly = await call('create_note', { images: [image.image.storagePath] });
  assert.equal((await call('get_note', { id: imageOnly.id })).item.payload.media.length, 1);
  const textOnly = await call('create_note', { text: 'MCP text only' });
  assert.equal((await call('get_note', { id: textOnly.id })).item.annotation, 'MCP text only');
  const unrelatedImage = await client.callTool({ name: 'get_note_image', arguments: { id: textOnly.id, path: image.image.storagePath } });
  assert.equal(unrelatedImage.isError, true);
  const firstPage = await call('search_notes', { limit: 1 });
  assert.equal(firstPage.items.length, 1);
  assert.ok(firstPage.nextCursor);
  const secondPage = await call('search_notes', { limit: 1, cursor: firstPage.nextCursor });
  assert.notEqual(secondPage.items[0].id, firstPage.items[0].id);
  const found = await call('search_notes', { tag: 'Alpha', query: 'integration' });
  assert.ok(found.items.some((item: { id: string }) => item.id === id));
  const updated = await call('update_note', { id, annotation: 'Changed', tags: ['Gamma'] });
  assert.equal(updated.item.annotation, 'Changed');
  const archived = await call('set_note_archived', { id, archived: true });
  assert.equal(archived.item.archived, true);
  const hidden = await call('search_notes', { id });
  assert.equal(hidden.items.length, 0);
  const visible = await call('search_notes', { id, archived: true });
  assert.equal(visible.items.length, 1);
  const link = await call('create_note_from_link', { url: 'https://1.1.1.1/', tags: ['Links'] });
  assert.equal(link.extractionAvailable, true);
  assert.equal(link.itemType, 'link');
  const raw = await call('get_raw_extractions', { id });
  assert.deepEqual(raw.extractions, []);
  const bad = await client.callTool({ name: 'get_note', arguments: { id: '9999999999999' } });
  assert.equal(bad.isError, true);
  console.log('MCP integration passed: tools, auth, image, CRUD, search, archive, link, raw, errors');
} finally { await client.close(); }
