import { createServer, request } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { substackUrl } from '../lib/capture/substack/urls.mjs';

const apiToken = process.env.API_TOKEN;
const publicToken = process.env.QA_PUBLIC_TOKEN || 'local-qa';
const allowedOrigin = process.env.QA_ALLOWED_ORIGIN;
const upstream = process.env.QA_UPSTREAM_URL;
const port = Number(process.env.QA_PROXY_PORT || 3118);

if (!apiToken || !allowedOrigin || !upstream || !Number.isInteger(port))
  throw new Error(
    'Set API_TOKEN, QA_ALLOWED_ORIGIN, QA_UPSTREAM_URL, and a valid QA_PROXY_PORT.',
  );

const server = createServer((incoming, outgoing) => {
  if (!incoming.url?.startsWith('/v1/')) {
    outgoing.writeHead(404).end();
    return;
  }
  if (incoming.headers.origin !== allowedOrigin) {
    outgoing.writeHead(403).end();
    return;
  }

  const cors = {
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Headers':
      'Authorization, Content-Type, Idempotency-Key',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'Access-Control-Expose-Headers': 'X-Substack-Status, X-Substack-Location',
    Vary: 'Origin',
  };
  if (incoming.method === 'OPTIONS') {
    outgoing.writeHead(204, cors).end();
    return;
  }
  if (incoming.headers.authorization !== `Bearer ${publicToken}`) {
    outgoing.writeHead(401, cors).end();
    return;
  }

  if (incoming.url.startsWith('/v1/qa/substack?')) {
    const rawUrl = new URL(incoming.url, 'http://127.0.0.1').searchParams.get(
      'url',
    );
    const sourceUrl = substackUrl(rawUrl);
    if (incoming.method !== 'GET' || !sourceUrl) {
      outgoing.writeHead(400, cors).end();
      return;
    }
    const source = httpsRequest(
      sourceUrl,
      {
        headers: { Accept: incoming.headers.accept || 'application/json' },
        timeout: 8000,
      },
      (response) => {
        if (response.statusCode >= 300 && response.statusCode < 400) {
          outgoing
            .writeHead(200, {
              ...cors,
              'X-Substack-Status': String(response.statusCode),
              'X-Substack-Location': response.headers.location || '',
            })
            .end();
          response.resume();
          return;
        }
        const publicHeaders = { ...response.headers };
        delete publicHeaders['set-cookie'];
        outgoing.writeHead(response.statusCode || 502, {
          ...publicHeaders,
          ...cors,
        });
        response.pipe(outgoing);
      },
    );
    source.on('timeout', () => source.destroy());
    source.on('error', () => {
      if (!outgoing.headersSent) outgoing.writeHead(502, cors);
      outgoing.end();
    });
    source.end();
    return;
  }

  const target = new URL(incoming.url, upstream);
  const headers = {
    ...incoming.headers,
    host: target.host,
    authorization: `Bearer ${apiToken}`,
  };
  delete headers.origin;
  const forwarded = request(
    target,
    { method: incoming.method, headers },
    (response) => {
      outgoing.writeHead(response.statusCode || 502, {
        ...response.headers,
        ...cors,
      });
      response.pipe(outgoing);
    },
  );
  forwarded.on('error', () => {
    if (!outgoing.headersSent) outgoing.writeHead(502, cors);
    outgoing.end();
  });
  incoming.pipe(forwarded);
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Local QA proxy listening on 127.0.0.1:${port}`);
});
