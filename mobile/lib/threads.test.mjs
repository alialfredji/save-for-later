import assert from 'node:assert/strict';
import test from 'node:test';
import {
  identifyThreadsUrl,
  parseThreadsPage,
  enrichThreadsUrl,
} from './capture/threads/index.mjs';
import {
  buildManualCapture,
  runCaptureEnrichment,
  retryCapturePayload,
  isPendingCaptureItem,
} from './capture/pipeline.mjs';
import { buildShareCapture } from './share-capture.js';
import { canonicalPayloadFromExtraction } from './saved-item.mjs';

const url = 'https://www.threads.com/@creator/post/abc';
const root = {
  code: 'abc',
  pk: 'root',
  user: { username: 'creator', full_name: 'Creator' },
  caption: { text: 'Root caption https://example.com/article' },
  taken_at: 1700000000,
  like_count: 0,
  text_post_app_info: { direct_reply_count: 3 },
  carousel_media: [
    {
      pk: '1',
      image_versions2: {
        candidates: [{ url: 'https://cdn.example.com/one.jpg' }],
      },
    },
    {
      pk: '2',
      video_versions: [{ url: 'https://cdn.example.com/two.mp4' }],
      image_versions2: {
        candidates: [{ url: 'https://cdn.example.com/two.jpg' }],
      },
    },
  ],
};
const reply = {
  code: 'reply',
  pk: 'reply1',
  caption: { text: 'Reply body' },
  user: { username: 'reader' },
  text_post_app_info: {
    is_reply: true,
    reply_to_author: { username: 'creator' },
  },
};
const thread = (post) => ({ node: { thread_items: [{ post }] } });
const fixture = (data) =>
  `<script type="application/json">${JSON.stringify(data)}</script>`;
const page = fixture({
  media: root,
  data: {
    edges: [thread(root), thread(reply)],
    page_info: { has_next_page: true },
  },
  relatedPosts: {
    threads: [
      {
        thread_items: [
          {
            post: {
              ...reply,
              code: 'recommendation',
              caption: { text: 'NOT A REPLY' },
            },
          },
        ],
      },
    ],
  },
});
const response = (html) =>
  new Response(html, { headers: { 'content-type': 'text/html' } });

test('normalizes Threads domains, post/embed/profile/share/topic/feed URLs and strips trackers', () => {
  for (const [path, type] of [
    ['@creator/post/abc', 'post'],
    ['@creator/post/abc/embed', 'post'],
    ['post/abc', 'post'],
    ['@creator', 'profile'],
    ['share/token', 'share'],
    ['t/topic', 'topic'],
    ['f/feed', 'feed'],
  ]) {
    const identity = identifyThreadsUrl(
      `http://threads.net/${path}?xmt=secret&utm_source=test#fragment`,
    );
    assert.equal(identity.objectType, type);
    assert.equal(identity.canonicalUrl.includes('threads.com'), true);
    assert.equal(identity.canonicalUrl.includes('secret'), false);
  }
  for (const bad of [
    'file:///abc',
    'https://threads.com.evil.com/@creator',
    'https://user:secret@threads.com/@creator',
    'https://threads.com:8081/@creator',
  ])
    assert.equal(identifyThreadsUrl(bad), null);
});

test('extracts root, ordered mixed media, public counts, dates and linked article', () => {
  const result = parseThreadsPage(page, identifyThreadsUrl(url));
  assert.equal(result.content.body, root.caption.text);
  assert.equal(result.content.author, 'Creator');
  assert.equal(result.content.stats.likes, 0);
  assert.equal(result.content.publishedAt, '2023-11-14T22:13:20.000Z');
  assert.deepEqual(
    result.media.map((item) => [item.kind, item.position]),
    [
      ['image', 0],
      ['video', 1],
    ],
  );
  assert.equal(result.media[1].thumbnailUrl, 'https://cdn.example.com/two.jpg');
  assert.equal(result.transcript.state, 'unavailable');
  assert.equal(result.relations[0].canonicalUrl, 'https://example.com/article');
});

test('only captures replies from root connection, excluding recommendation feeds', () => {
  const result = parseThreadsPage(page, identifyThreadsUrl(url));
  assert.equal(result.conversation.capturedCount, 1);
  assert.equal(result.conversation.truncated, true);
  assert.equal(result.conversation.items[0].type, 'reply');
  assert.equal(result.conversation.items[0].replyToAuthor, 'creator');
  assert.equal(JSON.stringify(result).includes('NOT A REPLY'), false);
  const payload = canonicalPayloadFromExtraction(result);
  assert.equal(payload.comments.items[0].text, 'Reply body');
  assert.equal(payload.comments.items[0].author.handle, 'reader');
  assert.equal(payload.comments.items[0].parentId, 'root');
  assert.equal(payload.comments.reportedCount, 3);
  assert.equal('media' in payload.comments.items[0], false);
});

test('captures current Threads self thread and direct reply connections across scripts', () => {
  const continuation = { ...reply, code: 'continuation', user: root.user };
  const unrelated = { ...reply, code: 'unrelated' };
  const html = [
    fixture({ media: root }),
    fixture({
      data: {
        media: {
          id: 'root_123',
          text_post_app_info: {
            self_thread: {
              posts: {
                edges: [{ node: continuation }],
                page_info: { has_next_page: false },
              },
            },
            direct_replies: {
              edges: [{ node: reply }],
              page_info: { has_next_page: false },
            },
          },
        },
        relatedPosts: { threads: [{ thread_items: [{ post: unrelated }] }] },
      },
    }),
    fixture({
      media: {
        id: 'other_123',
        text_post_app_info: {
          direct_replies: { edges: [{ node: unrelated }] },
        },
      },
    }),
  ].join('');
  const result = parseThreadsPage(html, identifyThreadsUrl(url));
  assert.equal(result.conversation.capturedCount, 2);
  assert.deepEqual(
    result.conversation.items.map((item) => item.objectId),
    ['continuation', 'reply'],
  );
  assert.equal(result.conversation.items[0].type, 'author_continuation');
  assert.equal(result.conversation.items[1].parentId, 'root');
  assert.equal(result.conversation.truncated, false);
  assert.equal(JSON.stringify(result).includes('unrelated'), false);
});

test('keeps reply likes and media only when present, without treating parent siblings as comments', () => {
  const liked = {
    ...reply,
    code: 'child',
    pk: 'child-id',
    like_count: 4,
    image_versions2: {
      candidates: [{ url: 'https://cdn.example.com/reply.jpg' }],
    },
  };
  const savedReply = {
    ...reply,
    code: 'abc',
    pk: 'saved-id',
    text_post_app_info: { is_reply: true, direct_reply_count: 1 },
  };
  const result = parseThreadsPage(
    fixture({
      media: savedReply,
      conversation: {
        edges: [
          {
            node: {
              thread_items: [
                { post: { ...root, code: 'parent' } },
                { post: savedReply },
                { post: liked },
              ],
            },
          },
          thread({ ...reply, code: 'sibling' }),
        ],
        page_info: { has_next_page: false },
      },
    }),
    identifyThreadsUrl(url),
  );
  const payload = canonicalPayloadFromExtraction(result);
  assert.equal(payload.comments.items.length, 1);
  assert.equal(payload.comments.items[0].likes, 4);
  assert.equal(payload.comments.items[0].parentId, 'saved-id');
  assert.equal(payload.comments.items[0].media[0].type, 'image');
});

test('deduplicates and bounds replies; distinguishes author continuation and keeps quoted context', () => {
  const continuation = { ...reply, code: 'continued', user: root.user };
  const many = Array.from({ length: 60 }, (_, i) =>
    thread({ ...reply, code: `reply${i}` }),
  );
  const result = parseThreadsPage(
    fixture({
      root: {
        ...root,
        text_post_app_info: { share_info: { quoted_post: reply } },
      },
      conversation: {
        edges: [
          thread(root),
          thread(continuation),
          thread(continuation),
          ...many,
        ],
        page_info: { has_next_page: false },
      },
    }),
    identifyThreadsUrl(url),
  );
  assert.equal(result.conversation.capturedCount, 50);
  assert.equal(result.conversation.truncated, true);
  assert.equal(result.conversation.items[0].type, 'author_continuation');
  assert.equal(
    result.relations.find((item) => item.type === 'quoted_post').content.body,
    'Reply body',
  );
});

test('captures public transcript text and strips all session and logging tokens', () => {
  const result = parseThreadsPage(
    fixture({
      ...root,
      transcription_data: { text: 'Spoken words', language: 'en' },
      logging_info_token: 'LOGGING_SECRET',
      organic_tracking_token: 'TRACKER_SECRET',
      __token: 'SESSION_SECRET',
      user: { ...root.user, access_token: 'AUTH_SECRET' },
    }),
    identifyThreadsUrl(url),
  );
  assert.equal(result.transcript.text, 'Spoken words');
  for (const secret of [
    'LOGGING_SECRET',
    'TRACKER_SECRET',
    'SESSION_SECRET',
    'AUTH_SECRET',
  ])
    assert.equal(JSON.stringify(result).includes(secret), false);
});

test('uses Open Graph and JSON-LD fallback, decodes entities, rejects login shell/local media', () => {
  const result = parseThreadsPage(
    '<meta property="og:title" content="Creator (&#064;creator)"><meta property="og:description" content="A &amp; B"><meta property="og:image" content="http://127.0.0.1/private">',
    identifyThreadsUrl(url),
  );
  assert.equal(result.content.body, 'A & B');
  assert.equal(result.content.title, 'Creator (@creator)');
  assert.deepEqual(result.media, []);
  assert.equal(
    parseThreadsPage(
      '<meta property="og:title" content="Threads"><meta property="og:description" content="Say more with Threads">',
      identifyThreadsUrl(url),
    ).useful,
    false,
  );
});

test('follows public share redirect without credentials or tracker propagation', async () => {
  const calls = [];
  const result = await enrichThreadsUrl('https://www.threads.com/share/token', {
    fetchImpl: async (target, options) => {
      calls.push(target);
      assert.equal(options.credentials, 'omit');
      assert.equal(options.redirect, 'manual');
      if (target.includes('/share/'))
        return new Response(null, {
          status: 302,
          headers: { location: `${url}?xmt=secret` },
        });
      return response(page);
    },
  });
  assert.equal(result.identity.objectId, 'abc');
  assert.equal(calls[1], url);
});

test('retries once when the first public page omits known replies', async () => {
  let calls = 0;
  const result = await enrichThreadsUrl(url, {
    fetchImpl: async () => {
      calls += 1;
      return response(calls === 1 ? fixture({ media: root }) : page);
    },
  });
  assert.equal(calls, 2);
  assert.equal(result.conversation.capturedCount, 1);
});

test('embed fallback keeps embed request path and retains original failed-page warning', async () => {
  const calls = [];
  const result = await enrichThreadsUrl(url, {
    fetchImpl: async (target) => {
      calls.push(target);
      return target.endsWith('/embed')
        ? response(page)
        : new Response('', { status: 429 });
    },
  });
  assert.equal(calls[1], `${url}/embed`);
  assert.equal(result.content.author, 'Creator');
  assert.match(result.warnings[0], /429/);
});

test('rejects external redirects, oversized responses and redirect loops', async () => {
  let calls = 0;
  await assert.rejects(
    enrichThreadsUrl('https://threads.com/share/abc', {
      fetchImpl: async () => {
        calls += 1;
        return new Response(null, {
          status: 302,
          headers: { location: 'http://127.0.0.1/private' },
        });
      },
    }),
    /outside supported/,
  );
  assert.equal(calls, 1);
  await assert.rejects(
    enrichThreadsUrl(url, {
      fetchImpl: async () =>
        new Response('', { headers: { 'content-length': '99999999' } }),
    }),
    /capture limit/,
  );
  await assert.rejects(
    enrichThreadsUrl('https://www.threads.com/share/loop', {
      fetchImpl: async () =>
        new Response(null, {
          status: 302,
          headers: { location: '/share/loop' },
        }),
    }),
    /redirect limit/,
  );
});

test('manual and repeated native shares save pending, preserve receipt, then persist conversation', async () => {
  const payloads = [
    buildManualCapture(url),
    ...Array.from({ length: 2 }, () =>
      buildShareCapture({
        sharedPayloads: [{ value: url }],
        resolvedSharedPayloads: [],
      }),
    ),
  ];
  for (const payload of payloads) {
    assert.equal(payload.identity.platform, 'threads');
    assert.equal(payload.jobs.enrichment.state, 'pending');
    const receipt = payload.capture;
    let saved = { id: 'local', payload };
    const states = [];
    assert.equal(isPendingCaptureItem(saved), true);
    await runCaptureEnrichment(
      saved,
      async (item, changes) => {
        saved = { ...item, ...changes };
        states.push(saved.payload.jobs.enrichment.state);
        return saved;
      },
      { fetchImpl: async () => response(page) },
    );
    assert.deepEqual(states, ['running', 'complete']);
    assert.deepEqual(saved.payload.capture, receipt);
    assert.equal(saved.payload.conversation.capturedCount, 1);
  }
});

test('failed enrichment preserves saved share and supports retry', async () => {
  let saved = { payload: buildManualCapture(url) };
  await assert.rejects(
    runCaptureEnrichment(
      saved,
      async (item, changes) => {
        saved = { ...item, ...changes };
        return saved;
      },
      { fetchImpl: async () => new Response('', { status: 404 }) },
    ),
    /404/,
  );
  assert.equal(saved.payload.jobs.enrichment.state, 'failed');
  assert.equal(saved.payload.capture.submitted_url, url);
  assert.equal(
    retryCapturePayload(saved.payload).jobs.enrichment.state,
    'pending',
  );
});
