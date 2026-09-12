import assert from 'node:assert/strict';
import test from 'node:test';

import { createApiClient } from './api-client.mjs';

test('sends bearer auth and preserves an idempotency key', async () => {
  let received;
  const client = createApiClient({
    getConfig: async () => ({
      apiUrl: 'https://api.example.test/',
      token: 'secret',
    }),
    fetchImpl: async (url, options) => {
      received = { url, options };
      return new Response(JSON.stringify({ item: { id: '1' } }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });
  await client.request('/v1/saved-items', {
    method: 'POST',
    headers: { 'Idempotency-Key': 'action-1' },
    body: JSON.stringify({ itemType: 'note' }),
  });
  assert.equal(received.url, 'https://api.example.test/v1/saved-items');
  assert.equal(received.options.headers.Authorization, 'Bearer secret');
  assert.equal(received.options.headers['Idempotency-Key'], 'action-1');
  assert.equal(received.options.headers['Content-Type'], 'application/json');
});

test('bodyless retry POST omits JSON content type', async () => {
  let headers;
  const client = createApiClient({
    getConfig: async () => ({
      apiUrl: 'https://api.example.test',
      token: 'secret',
    }),
    fetchImpl: async (_url, options) => {
      headers = options.headers;
      return new Response(JSON.stringify({ item: { id: '1' } }), {
        status: 200,
      });
    },
  });
  await client.request('/v1/saved-items/1/process/retry', { method: 'POST' });
  assert.equal(headers['Content-Type'], undefined);
});

test('surfaces the structured API error message', async () => {
  const client = createApiClient({
    getConfig: async () => ({
      apiUrl: 'https://api.example.test',
      token: 'secret',
    }),
    fetchImpl: async () =>
      new Response(
        JSON.stringify({ error: { code: 'BAD', message: 'Nope' } }),
        {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        },
      ),
  });
  await assert.rejects(() => client.request('/v1/saved-items'), /Nope/);
});
