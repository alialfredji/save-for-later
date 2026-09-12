import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canHandleLinkedInUrl,
  identifyLinkedInUrl,
  extractLinkedInPage,
  enrichLinkedInUrl,
} from './capture/linkedin/index.mjs';
import {
  buildManualCapture,
  isPendingCaptureItem,
  runCaptureEnrichment,
  retryCapturePayload,
} from './capture/pipeline.mjs';
import { canonicalPayloadFromExtraction } from './saved-item.mjs';

const url = 'https://www.linkedin.com/posts/example_activity-12345-abc';
const image = 'https://media.licdn.com/dms/image/test';
const page = (data, extra = '') =>
  `<script type="application/ld+json">${JSON.stringify(data)}</script>${extra}`;
const post = {
  '@type': 'SocialMediaPosting',
  '@id': url,
  headline: 'A post',
  articleBody: 'Body &amp; context',
  author: {
    name: 'Example',
    url: 'https://www.linkedin.com/in/example',
    interactionStatistic: {
      interactionType: 'http://schema.org/FollowAction',
      userInteractionCount: 42,
    },
  },
  image: [{ url: image }, { url: `${image}2` }],
  interactionStatistic: [
    {
      interactionType: 'https://schema.org/LikeAction',
      userInteractionCount: 7,
    },
    {
      interactionType: 'http://schema.org/CommentAction',
      userInteractionCount: 12,
    },
  ],
  comment: [
    {
      text: 'Public reply',
      author: { name: 'Reader' },
      datePublished: '2026-09-09T11:48:34.590Z',
      interactionStatistic: {
        interactionType: 'https://schema.org/LikeAction',
        userInteractionCount: 0,
      },
    },
  ],
};
const response = (body, resolved = url, status = 200, headers = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  url: resolved,
  headers: new Headers(headers),
  text: async () => body,
});

test('LinkedIn identities preserve meaningful parameters and remove tracking', () => {
  const identity = identifyLinkedInUrl(
    `${url}?utm_source=share&rcm=member&foo=bar#fragment`,
  );
  assert.equal(identity.objectId, '12345');
  assert.equal(identity.urn, 'urn:li:activity:12345');
  assert.equal(identity.canonicalUrl, `${url}?foo=bar`);
  for (const [path, type] of [
    ['in/example', 'profile'],
    ['company/example', 'organization'],
    ['pulse/example', 'article'],
    ['jobs/view/123', 'job'],
    ['events/123', 'event'],
    ['video/live/123', 'video'],
    ['newsletters/123', 'newsletter'],
    ['feed/update/urn:li:ugcPost:123', 'post'],
  ])
    assert.equal(
      identifyLinkedInUrl(`https://uk.linkedin.com/${path}`).objectType,
      type,
    );
  assert.equal(
    identifyLinkedInUrl('https://lnkd.in/p/example').objectType,
    'redirect',
  );
  for (const bad of [
    'https://linkedin.com.evil.test/post',
    'https://user:secret@linkedin.com/in/a',
    'https://linkedin.com:8080/a',
    'file://linkedin.com/a',
  ])
    assert.equal(canHandleLinkedInUrl(bad), false);
});

test('extracts root content, ordered images, sampled comments and statistics', () => {
  const result = extractLinkedInPage(page(post), identifyLinkedInUrl(url));
  assert.equal(result.content.body, 'Body & context');
  assert.equal(result.content.author, 'Example');
  assert.equal(result.content.stats.likes, 7);
  assert.equal(result.content.stats.comments, 12);
  assert.equal(result.media.length, 2);
  assert.equal(result.relations[0].content.author, 'Reader');
  assert.equal(result.content.raw.structured[0]['@type'], 'SocialMediaPosting');
  const payload = canonicalPayloadFromExtraction(result);
  assert.equal(payload.engagement.likes, 7);
  assert.equal(payload.engagement.comments, 12);
  assert.equal(payload.author.followers, 42);
  assert.equal(payload.comments.items[0].author.name, 'Reader');
  assert.equal(payload.comments.items[0].createdAt, '2026-09-09T11:48:34.590Z');
  assert.equal(payload.comments.items[0].likes, 0);
  assert.equal(payload.comments.reportedCount, 12);
  assert.equal(payload.comments.truncated, true);
});

test('captures video and distinguishes unavailable captions from successful transcripts', () => {
  const video = {
    '@type': 'VideoObject',
    name: 'Clip',
    contentUrl: 'https://dms.licdn.com/video',
    thumbnailUrl: image,
    description: 'Caption',
  };
  const result = extractLinkedInPage(page(video), identifyLinkedInUrl(url));
  assert.deepEqual(
    result.media.map((m) => m.type),
    ['video', 'thumbnail'],
  );
  assert.equal(result.transcript.reason, 'public_captions_unavailable');
  assert.equal(
    extractLinkedInPage(
      page({ ...video, transcript: 'Hello' }),
      identifyLinkedInUrl(url),
    ).transcript.text,
    'Hello',
  );
});

test('resolves short links with bounded redirects and refuses unexpected hosts before fetching', async () => {
  let calls = 0;
  const fetch = async () => {
    calls++;
    return calls === 1
      ? response('', '', 302, { location: url })
      : response(page(post));
  };
  const result = await enrichLinkedInUrl('https://lnkd.in/p/test', { fetch });
  assert.equal(result.identity.submittedUrl, 'https://lnkd.in/p/test');
  assert.equal(calls, 2);
  calls = 0;
  await assert.rejects(
    enrichLinkedInUrl(url, {
      fetch: async () => {
        calls++;
        return response('', '', 302, { location: 'http://127.0.0.1/private' });
      },
    }),
    /unsupported host/,
  );
  assert.equal(calls, 1);
  await assert.rejects(
    enrichLinkedInUrl(url, {
      fetch: async () => response('', '', 302, { location: url }),
    }),
    /redirect limit/,
  );
});

test('rejects login walls and oversized responses', async () => {
  assert.throws(
    () =>
      extractLinkedInPage(
        '<title>LinkedIn Login, Sign in</title>',
        identifyLinkedInUrl(url),
      ),
    /sign in/,
  );
  await assert.rejects(
    enrichLinkedInUrl(url, {
      fetch: async () =>
        response('', url, 200, { 'content-length': '2000001' }),
    }),
    /capture limit/,
  );
});

test('debug source excludes unrelated metadata and credential-like fields', () => {
  const result = extractLinkedInPage(
    page(
      {
        ...post,
        accessToken: 'secret',
        nested: { sessionId: 'private', useful: 'retained' },
      },
      '<meta name="csrf-token" content="secret"><meta property="og:title" content="Public">',
    ),
    identifyLinkedInUrl(url),
  );
  assert.equal(result.content.raw.metadata['csrf-token'], undefined);
  assert.equal(result.content.raw.structured[0].accessToken, undefined);
  assert.deepEqual(result.content.raw.structured[0].nested, {
    useful: 'retained',
  });
});

test('document slides and text preserve page order; document failure retains post', async () => {
  const manifestUrl = 'https://media.licdn.com/manifest';
  const config = JSON.stringify({
    doc: { manifestUrl, totalPageCount: 2 },
  }).replaceAll('"', '&quot;');
  const html = page(
    post,
    `<iframe data-native-document-config="${config}"></iframe>`,
  );
  const fetch = async (u) =>
    response(
      u === url
        ? html
        : JSON.stringify(
            u === manifestUrl
              ? {
                  perResolutions: [
                    {
                      width: 810,
                      imageManifestUrl: 'https://media.licdn.com/images',
                    },
                  ],
                  transcriptManifestUrl: 'https://media.licdn.com/text',
                }
              : u.endsWith('/images')
                ? { pages: [image, `${image}2`] }
                : { pages: ['First page', 'Second page'] },
          ),
      u,
    );
  const result = await enrichLinkedInUrl(url, { fetch });
  assert.deepEqual(
    result.media
      .filter((m) => m.role === 'document_slide')
      .map((m) => m.position),
    [1, 2],
  );
  assert.equal(
    result.relations.find((r) => r.type === 'document_page').content.body,
    'First page',
  );
  const partial = await enrichLinkedInUrl(url, {
    fetch: async (u) => (u === url ? response(html) : response('', u, 403)),
  });
  assert.equal(partial.content.title, 'A post');
  assert.ok(
    partial.warnings.some((w) => w.includes('Document enrichment incomplete')),
  );
});

test('manual saves enter shared pending lifecycle; success and retry preserve receipt', async () => {
  const payload = buildManualCapture(url);
  const item = { _localId: 'local', payload };
  assert.ok(isPendingCaptureItem(item));
  const states = [];
  const result = await runCaptureEnrichment(
    item,
    async (current, update) => {
      states.push(update.payload.jobs.enrichment.state);
      return { ...current, ...update };
    },
    { fetch: async () => response(page(post)) },
  );
  assert.deepEqual(states, ['running', 'complete']);
  assert.deepEqual(result.payload.capture, payload.capture);
  assert.equal(
    retryCapturePayload(result.payload).jobs.enrichment.state,
    'pending',
  );
  const failures = [];
  await assert.rejects(
    runCaptureEnrichment(
      item,
      async (current, update) => {
        failures.push(update.payload.jobs.enrichment.state);
        return { ...current, ...update };
      },
      { fetch: async () => response('', url, 403) },
    ),
    /403/,
  );
  assert.deepEqual(failures, ['running', 'failed']);
});
