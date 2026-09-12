import assert from 'node:assert/strict';
import test from 'node:test';
import Fastify from 'fastify';
import { publicFetchRoutes } from '../src/routes/public-fetch.js';

test('public fetch returns supported content and rejects unsafe URLs and redirects', async () => {
  const requested: string[] = [];
  const app = Fastify();
  await publicFetchRoutes(app, async (url) => {
    requested.push(String(url));
    if (String(url).endsWith('/redirect'))
      return new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/private' } });
    return new Response('public page', { status: 200 });
  });

  const valid = await app.inject({ method: 'POST', url: '/public-fetch', payload: { url: 'https://www.threads.com/@user/post/example' } });
  assert.equal(valid.statusCode, 200);
  assert.equal(valid.json().body, 'public page');
  assert.equal(valid.json().url, 'https://www.threads.com/@user/post/example');

  for (const url of ['http://127.0.0.1/private', 'https://www.threads.com.evil.test/', 'https://localhost/', 'https://www.threads.com:444/']) {
    const blocked = await app.inject({ method: 'POST', url: '/public-fetch', payload: { url } });
    assert.equal(blocked.statusCode, 400);
  }
  const redirect = await app.inject({ method: 'POST', url: '/public-fetch', payload: { url: 'https://www.threads.com/redirect' } });
  assert.equal(redirect.statusCode, 400);
  assert.deepEqual(requested, ['https://www.threads.com/@user/post/example', 'https://www.threads.com/redirect']);
  await app.close();
});
