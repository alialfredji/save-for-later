import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
const allowedHosts = new Set([
  'threads.com', 'www.threads.com',
  'instagram.com', 'www.instagram.com',
  'linkedin.com', 'www.linkedin.com', 'lnkd.in',
  'x.com', 'twitter.com', 'www.twitter.com', 't.co',
  'api.fxtwitter.com', 'cdn.syndication.twimg.com',
  'youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be',
  'tiktok.com', 'www.tiktok.com', 'vm.tiktok.com', 'vt.tiktok.com',
]);
const requestSchema = z.object({
  url: z.url().max(4096),
  method: z.enum(['GET', 'POST']).default('GET'),
  redirect: z.enum(['follow', 'manual']).default('follow'),
  headers: z.record(z.string(), z.string()).default({}),
  body: z.string().max(100_000).optional(),
}).strict();

function publicUrl(value: string) {
  const url = new URL(value);
  const host = url.hostname.toLowerCase();
  if (url.protocol !== 'https:' || url.port || url.username || url.password ||
      (!allowedHosts.has(host) && !/^[a-z]{2}\.linkedin\.com$/.test(host) &&
       !host.endsWith('.googlevideo.com'))) {
    throw new Error('Unsupported public capture host');
  }
  return url;
}

export async function publicFetchRoutes(app: FastifyInstance, fetcher: typeof fetch = fetch) {
  app.post('/public-fetch', async (request, reply) => {
    const input = requestSchema.parse(request.body);
    let url: URL;
    try { url = publicUrl(input.url); }
    catch { return reply.code(400).send({ error: 'Unsupported public capture URL' }); }

    const headers = new Headers();
    for (const [key, value] of Object.entries(input.headers)) {
      if (['accept', 'accept-language', 'content-type', 'user-agent'].includes(key.toLowerCase()))
        headers.set(key, value);
    }
    if (url.hostname.endsWith('youtube.com')) headers.set('Cookie', 'SOCS=CAI');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    try {
      for (let redirects = 0; redirects <= 5; redirects++) {
        const response = await fetcher(url, {
          method: input.method,
          headers,
          body: input.method === 'POST' ? input.body : undefined,
          redirect: 'manual',
          signal: controller.signal,
        });
        const location = response.headers.get('location');
        if (input.redirect === 'follow' && response.status >= 300 && response.status < 400 && location) {
          try { url = publicUrl(new URL(location, url).href); }
          catch { return reply.code(400).send({ error: 'Redirect left supported public hosts' }); }
          continue;
        }
        if (Number(response.headers.get('content-length')) > MAX_RESPONSE_BYTES)
          return reply.code(413).send({ error: 'Public response is too large' });
        const reader = response.body?.getReader();
        const chunks: Uint8Array[] = [];
        let size = 0;
        if (reader) {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > MAX_RESPONSE_BYTES) {
              await reader.cancel();
              return reply.code(413).send({ error: 'Public response is too large' });
            }
            chunks.push(value);
          }
        }
        const body = Buffer.concat(chunks).toString('utf8');
        return {
          status: response.status,
          url: url.href,
          location,
          contentLength: size,
          body,
        };
      }
      return reply.code(400).send({ error: 'Too many public redirects' });
    } finally { clearTimeout(timer); }
  });
}
