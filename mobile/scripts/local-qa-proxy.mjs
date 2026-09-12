import { createServer, request } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { lookup } from 'node:dns/promises';
import { BlockList } from 'node:net';
import { substackUrl } from '../lib/capture/substack/urls.mjs';

const apiToken = process.env.API_TOKEN;
const publicToken = process.env.QA_PUBLIC_TOKEN || 'local-qa';
const allowedOrigin = process.env.QA_ALLOWED_ORIGIN;
const upstream = process.env.QA_UPSTREAM_URL;
const port = Number(process.env.QA_PROXY_PORT || 3118);
const allowedRedirects = new Map();
const blocked = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
])
  blocked.addSubnet(address, prefix, 'ipv4');

if (!apiToken || !allowedOrigin || !upstream || !Number.isInteger(port))
  throw new Error(
    'Set API_TOKEN, QA_ALLOWED_ORIGIN, QA_UPSTREAM_URL, and a valid QA_PROXY_PORT.',
  );

const server = createServer(async (incoming, outgoing) => {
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
    let custom = null;
    if (!sourceUrl && rawUrl) {
      try {
        const candidate = new URL(rawUrl);
        if (
          candidate.protocol === 'https:' &&
          !candidate.port &&
          !candidate.username &&
          !candidate.password &&
          allowedRedirects.get(candidate.href) > Date.now()
        )
          custom = candidate;
      } catch {
        /* Invalid external URL. */
      }
    }
    if (incoming.method !== 'GET' || (!sourceUrl && !custom)) {
      outgoing.writeHead(400, cors).end();
      return;
    }
    let pinnedAddress;
    if (custom) {
      try {
        const addresses = await lookup(custom.hostname, {
          family: 4,
          all: true,
        });
        if (
          !addresses.length ||
          addresses.some(({ address }) => blocked.check(address, 'ipv4'))
        )
          throw new Error('Non-public redirect address.');
        pinnedAddress = addresses[0];
      } catch {
        outgoing.writeHead(400, cors).end();
        return;
      }
    }
    const source = httpsRequest(
      sourceUrl || custom,
      {
        headers: { Accept: incoming.headers.accept || 'application/json' },
        timeout: 8000,
        ...(pinnedAddress
          ? {
              lookup: (_host, options, callback) =>
                options.all
                  ? callback(null, [pinnedAddress])
                  : callback(null, pinnedAddress.address, pinnedAddress.family),
            }
          : {}),
      },
      (response) => {
        if (response.statusCode >= 300 && response.statusCode < 400) {
          let destination;
          try {
            destination = new URL(
              response.headers.location,
              sourceUrl || custom,
            );
          } catch {
            outgoing.writeHead(502, cors).end();
            response.resume();
            return;
          }
          const postPage =
            sourceUrl &&
            /^\/(?:home\/post\/p-\d+|@[^/]+\/note\/p-\d+)$/.test(
              sourceUrl.pathname,
            ) &&
            /^\/p\/([a-z0-9-]+)\/?$/i.exec(destination.pathname);
          if (
            sourceUrl &&
            destination.protocol === 'https:' &&
            !destination.port &&
            !destination.username &&
            !destination.password &&
            (destination.pathname === sourceUrl.pathname || postPage) &&
            !substackUrl(destination.href)
          ) {
            allowedRedirects.set(destination.href, Date.now() + 60_000);
            if (postPage)
              allowedRedirects.set(
                new URL(`/api/v1/posts/${postPage[1]}`, destination).href,
                Date.now() + 60_000,
              );
          }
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
    source.on('error', (error) => {
      console.warn('Substack QA request failed:', error.code || error.name);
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
