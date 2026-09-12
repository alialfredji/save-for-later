import assert from 'node:assert/strict';
import test from 'node:test';
import { extractWebContent } from '../src/web/extract.js';
import { validateWebUrl, WebIssue } from '../src/web/fetch.js';
import { extractMediumFeedContent, mediumFeedUrl } from '../src/web/medium.js';

const page = (html: string, finalUrl = 'https://example.com/path') => ({
  finalUrl, contentType: 'text/html', body: Buffer.from(html), status: 200, bytes: Buffer.byteLength(html),
});

test('extracts title, description, author, date, body, images, and links without scripts or navigation', () => {
  const result = extractWebContent(page(`<!doctype html><html lang="en"><head>
    <title>Fallback</title><meta property="og:title" content="Open Graph title">
    <meta name="description" content="Useful description"><meta property="og:image" content="/hero.jpg">
    <link rel="canonical" href="/clean"><script type="application/ld+json">{"@type":"Article","headline":"Article title","datePublished":"2026-09-11","author":{"name":"Ada"}}</script>
    </head><body><nav>Menu</nav><article><h1>Article title</h1><p>Hello <b>world</b>.</p><script>secret()</script><a href="/related">Related</a></article></body></html>`));
  assert.equal(result.status, 'complete');
  assert.equal(result.canonicalUrl, 'https://example.com/clean');
  assert.equal(result.payload.content?.title, 'Article title');
  assert.equal(result.payload.content?.description, 'Useful description');
  assert.match(result.payload.content?.text || '', /Hello world/);
  assert.doesNotMatch(result.payload.content?.text || '', /Menu|secret/);
  assert.equal(result.payload.author?.name, 'Ada');
  assert.equal(result.payload.media?.[0]?.sourceUrl, 'https://example.com/hero.jpg');
  assert.equal(result.payload.links?.[0]?.url, 'https://example.com/related');
});

test('metadata-only page stays partial and unsupported resources stay visible as issues', () => {
  const metadataOnly = extractWebContent(page('<html><head><title>Only title</title></head><body></body></html>'));
  assert.equal(metadataOnly.status, 'partial');
  assert.equal(metadataOnly.issues?.[0]?.code, 'CONTENT_NOT_FOUND');
  const login = extractWebContent(page('<html><head><title>Members</title></head><body><p>Sign in to read this article</p></body></html>'));
  assert.equal(login.status, 'partial');
  assert.equal(login.issues?.[0]?.code, 'LOGIN_REQUIRED');
  assert.equal(extractWebContent(page('<main><p>Recoverable page</p>')).payload.content?.text, 'Recoverable page');
  assert.throws(() => extractWebContent({ ...page('%PDF'), contentType: 'application/pdf' }),
    (error: unknown) => error instanceof WebIssue && error.code === 'CONTENT_TYPE_UNSUPPORTED');
  assert.throws(() => extractWebContent({ ...page('<html><body>fake</body></html>'), contentType: 'image/png' }),
    (error: unknown) => error instanceof WebIssue && error.code === 'CONTENT_TYPE_UNSUPPORTED');
});

test('rejects unsafe URL forms and every unsafe resolved address', async () => {
  for (const url of ['http://example.com', 'https://user:pass@example.com', 'https://example.com:8443', 'https://127.0.0.1', 'https://[::1]', 'https://169.254.169.254']) {
    await assert.rejects(validateWebUrl(url), (error: unknown) => error instanceof WebIssue && ['INVALID_URL', 'UNSAFE_DESTINATION'].includes(error.code));
  }
  const rebound = ((host: string, options: unknown) => {
    void host; void options;
    return Promise.resolve([
    { address: '93.184.215.14', family: 4 }, { address: '10.0.0.1', family: 4 },
    ]);
  }) as typeof import('node:dns').promises.lookup;
  await assert.rejects(validateWebUrl('https://example.com', rebound),
    (error: unknown) => error instanceof WebIssue && error.code === 'UNSAFE_DESTINATION');
});

test('recovers a blocked Medium article from its public author feed', () => {
  const sourceUrl = 'https://medium.com/@writer/a-useful-post-abcdef123456?source=rss-feed';
  assert.equal(mediumFeedUrl(sourceUrl), 'https://medium.com/feed/@writer');
  assert.equal(mediumFeedUrl('https://example.com/@writer/a-useful-post-abcdef123456'), null);
  const xml = `<rss><channel><item><title>A useful post</title>
    <guid>https://medium.com/p/abcdef123456</guid><dc:creator>Writer</dc:creator>
    <pubDate>Sat, 12 Sep 2026 10:00:00 GMT</pubDate>
    <content:encoded><![CDATA[<h1>A useful post</h1><p>Full article text with enough detail to read.</p><script>secret()</script>]]></content:encoded>
  </item></channel></rss>`;
  const result = extractMediumFeedContent({ finalUrl: 'https://medium.com/feed/@writer', contentType: 'text/xml', body: Buffer.from(xml), status: 200, bytes: Buffer.byteLength(xml) }, sourceUrl);
  assert.equal(result.status, 'complete');
  assert.equal(result.canonicalUrl, 'https://medium.com/@writer/a-useful-post-abcdef123456');
  assert.equal(result.payload.content?.title, 'A useful post');
  assert.match(result.payload.content?.text || '', /Full article text/);
  assert.doesNotMatch(result.payload.content?.text || '', /secret/);
  assert.equal(result.payload.author?.name, 'Writer');
});
