import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canHandleSubstackUrl,
  identifySubstackUrl,
  enrichSubstackUrl,
} from './capture/substack/index.mjs';
import {
  canonicalPayloadFromExtraction,
  normalizeSavedItem,
} from './saved-item.mjs';
import {
  buildManualCapture,
  isPendingCaptureItem,
  runCaptureEnrichment,
} from './capture/pipeline.mjs';

const noteUrl =
  'https://substack.com/@orelzilberman/note/c-321407111?r=tracking&utm_source=share&keep=yes#fragment';
const image =
  'https://substack-post-media.s3.amazonaws.com/public/images/one.jpg?utm_source=share';

function response(value, url = 'https://substack.com/') {
  return {
    ok: true,
    status: 200,
    url,
    headers: { get: () => null },
    text: async () => JSON.stringify(value),
  };
}

test('classifies supported forms and preserves submitted URL', () => {
  const cases = [
    [noteUrl, 'note', 'note:321407111'],
    [
      'https://substack.com/profile/354103791-niharika-sikka/note/c-331834511?r=tracking',
      'note',
      'note:331834511',
    ],
    [
      'https://substack.com/@theaibreak/note/p-215218285',
      'article',
      'post:215218285',
    ],
    ['https://substack.com/home/post/p-215218285', 'article', 'post:215218285'],
    [
      'https://open.substack.com/pub/lenny/p/how-we-built-grok-bot-in-a-month',
      'article',
      null,
    ],
    [
      'https://lenny.substack.com/p/how-we-built-grok-bot-in-a-month',
      'article',
      null,
    ],
    [
      'https://substack.com/chat/7127686/post/370835cb-1234-1234-1234-123456789abc',
      'chat_thread',
      'chat:370835cb-1234-1234-1234-123456789abc',
    ],
  ];
  for (const [url, kind, id] of cases) {
    const identity = identifySubstackUrl(url);
    assert.equal(identity.objectType, kind);
    assert.equal(identity.platformItemId, id);
    assert.equal(identity.sourceUrl, url);
    assert.equal(canHandleSubstackUrl(url), true);
  }
  assert.equal(
    identifySubstackUrl(noteUrl).canonicalUrl,
    'https://substack.com/@orelzilberman/note/c-321407111?keep=yes',
  );
  assert.equal(buildManualCapture(noteUrl).identity.platform, 'substack');
});

test('rejects deceptive or unsupported URLs', () => {
  for (const url of [
    'http://substack.com/@a/note/c-1',
    'https://substack.com.example.org/@a/note/c-1',
    'https://evilsubstack.com/@a/note/c-1',
    'https://user:pass@substack.com/@a/note/c-1',
    'https://substack.com:8443/@a/note/c-1',
    'https://127.0.0.1/p/a',
    'https://substack.com/@a/profile',
    'https://example.com/p/substack',
  ])
    assert.equal(canHandleSubstackUrl(url), false, url);
});

test('maps a text Note and explicit zero engagement without provider data', async () => {
  const result = await enrichSubstackUrl(noteUrl, {
    fetchImpl: async (url) => {
      assert.equal(url, 'https://substack.com/api/v1/reader/comment/321407111');
      return response(
        {
          item: {
            comment: {
              id: 321407111,
              body: 'Deep breaths. Your readers are out there.',
              date: '2026-09-11T19:08:00.127Z',
              language: 'en',
              user_id: 42,
              name: 'Orel',
              handle: 'orelzilberman',
              reaction_count: 19,
              children_count: 3,
              restacks: 0,
              trackingParameters: { secret: 'discard' },
            },
          },
        },
        url,
      );
    },
  });
  const payload = canonicalPayloadFromExtraction(result);
  assert.deepEqual(
    {
      kind: payload.content.kind,
      text: payload.content.text,
      likes: payload.engagement.likes,
      comments: payload.engagement.comments,
      reposts: payload.engagement.reposts,
    },
    {
      kind: 'note',
      text: 'Deep breaths. Your readers are out there.',
      likes: 19,
      comments: 3,
      reposts: 0,
    },
  );
  assert.equal(JSON.stringify(payload).includes('trackingParameters'), false);
});

test('manual capture saves pending before enrichment and preserves user edits', async () => {
  let item = normalizeSavedItem({
    id: 'local',
    payload: buildManualCapture(noteUrl),
    annotation: 'My context',
    tags: ['read'],
  });
  assert.equal(item.processStatus, 'pending');
  assert.equal(isPendingCaptureItem(item), true);
  const states = [];
  await runCaptureEnrichment(
    item,
    async (current, changes) => {
      states.push(changes.processStatus);
      item = { ...current, ...changes };
      return item;
    },
    {
      fetchImpl: async (url) =>
        response(
          {
            item: {
              comment: {
                id: 321407111,
                body: 'A public Note.',
                reaction_count: 0,
              },
            },
          },
          url,
        ),
    },
  );
  assert.deepEqual(states, ['processing', 'complete']);
  assert.equal(item.sourceUrl, noteUrl);
  assert.equal(
    item.canonicalUrl,
    'https://substack.com/@orelzilberman/note/c-321407111?keep=yes',
  );
  assert.equal(item.annotation, 'My context');
  assert.deepEqual(item.tags, ['read']);
  assert.equal(item.payload.content.text, 'A public Note.');
});

test('keeps gallery order and cited links separate from Note body', async () => {
  const result = await enrichSubstackUrl(
    'https://substack.com/@a/note/c-333837840',
    {
      fetchImpl: async (url) =>
        response(
          {
            item: {
              comment: {
                id: 333837840,
                body: 'My gallery',
                attachments: [
                  { type: 'image', imageUrl: image, imageWidth: 100 },
                  {
                    type: 'image',
                    imageUrl:
                      'https://substack-post-media.s3.amazonaws.com/public/images/two.jpg',
                    imageWidth: 200,
                  },
                  {
                    type: 'post',
                    post: {
                      canonical_url: 'https://writer.substack.com/p/source',
                      title: 'Cited article',
                    },
                    postSelection: { text: 'A passage' },
                  },
                ],
              },
            },
          },
          url,
        ),
    },
  );
  const payload = canonicalPayloadFromExtraction(result);
  assert.deepEqual(
    payload.media.map((item) => item.position),
    [0, 1],
  );
  assert.equal(
    payload.media[0].sourceUrl,
    'https://substack-post-media.s3.amazonaws.com/public/images/one.jpg',
  );
  assert.equal(payload.links[0].title, 'Cited article');
  assert.equal(payload.links[0].description, 'A passage');
  assert.equal(payload.content.text, 'My gallery');
});

test('video Note records upload metadata without playback IDs', async () => {
  const result = await enrichSubstackUrl(
    'https://substack.com/@mdebaugh/note/c-334702421',
    {
      fetchImpl: async (url) =>
        response(
          {
            item: {
              comment: {
                id: 334702421,
                body: '',
                attachments: [
                  {
                    type: 'video',
                    media_upload_id: 'discard',
                    mediaUpload: {
                      duration: 57,
                      height: 1920,
                      width: 1080,
                      mux_playback_id: 'discard',
                    },
                  },
                ],
              },
            },
          },
          url,
        ),
    },
  );
  const payload = canonicalPayloadFromExtraction(result);
  assert.deepEqual(
    {
      type: payload.media[0].type,
      duration: payload.media[0].durationSeconds,
      width: payload.media[0].width,
      height: payload.media[0].height,
    },
    { type: 'video', duration: 57, width: 1080, height: 1920 },
  );
  assert.equal(JSON.stringify(payload).includes('mux'), false);
  assert.equal(JSON.stringify(payload).includes('media_upload_id'), false);
});

test('article maps public text, podcast metadata, and no signed audio or transcript', async () => {
  const url = 'https://lenny.substack.com/p/how-we-built-grok-bot-in-a-month';
  const result = await enrichSubstackUrl(url, {
    fetchImpl: async (requestUrl) =>
      response(
        {
          id: 214070217,
          slug: 'how-we-built-grok-bot-in-a-month',
          title: 'How we built Grok Bot',
          subtitle: 'A podcast episode',
          type: 'podcast',
          podcast_url: 'https://signed.example/audio?secret=123',
          podcast_duration: 3600.5,
          body_html:
            '<p>First paragraph.</p><p>Second paragraph.</p><script>secret</script><img src="https://substack-post-media.s3.amazonaws.com/public/images/body.jpg"><a href="https://example.com/reference">Reference</a>',
          cover_image: image,
          publishedBylines: [{ id: 7, name: 'Lenny', handle: 'lenny' }],
          post_date: '2026-09-08T12:31:49.184Z',
          reaction_count: 75,
          comment_count: 0,
          restacks: 0,
          voiceoverUpload: {
            transcript_url: 'https://signed.example/transcript',
          },
          canonical_url: url,
        },
        requestUrl,
      ),
  });
  const payload = canonicalPayloadFromExtraction(result);
  assert.equal(result.identity.platformItemId, 'post:214070217');
  assert.equal(payload.content.kind, 'article');
  assert.equal(payload.content.title, 'How we built Grok Bot');
  assert.equal(
    payload.content.text,
    'First paragraph.\n\nSecond paragraph.\n\nReference',
  );
  assert.deepEqual(
    payload.media.map((item) => item.type),
    ['image', 'image', 'audio'],
  );
  assert.equal(payload.media[2].durationSeconds, 3601);
  assert.equal(payload.links[0].url, 'https://example.com/reference');
  assert.equal(JSON.stringify(payload).includes('signed.example'), false);
  assert.equal(JSON.stringify(payload).includes('secret'), false);
});

test('p-prefixed Note share follows article path and keeps only paid preview', async () => {
  const calls = [];
  const result = await enrichSubstackUrl(
    'https://substack.com/@theaibreak/note/p-215218285',
    {
      fetchImpl: async (url) => {
        calls.push(url);
        if (url === 'https://substack.com/@theaibreak/note/p-215218285')
          return {
            status: 302,
            headers: {
              get: () =>
                'https://theaibreak.substack.com/p/tutorial-make-chatgpt-write-like',
            },
          };
        if (
          url ===
          'https://theaibreak.substack.com/p/tutorial-make-chatgpt-write-like'
        )
          return {
            ok: true,
            status: 200,
            url,
            headers: { get: () => null },
            text: async () =>
              '<link rel="canonical" href="https://theaibreak.substack.com/p/tutorial-make-chatgpt-write-like">',
          };
        return response(
          {
            id: 215218285,
            slug: 'tutorial-make-chatgpt-write-like',
            title: 'Paid article',
            audience: 'only_paid',
            truncated_body_text: 'Public preview.',
            body_html: '<p>Private full article text.</p>',
            reaction_count: 0,
          },
          url,
        );
      },
    },
  );
  const payload = canonicalPayloadFromExtraction(result);
  assert.equal(calls.length, 3);
  assert.equal(
    calls.some((url) => url.includes('/reader/comment/')),
    false,
  );
  assert.equal(result.identity.platformItemId, 'post:215218285');
  assert.equal(payload.content.text, 'Public preview.');
  assert.equal(JSON.stringify(payload).includes('Private full article'), false);
  assert.equal(payload.processing.issues[0].code, 'SUBSTACK_PAYWALLED');
});

test('primary video article does not duplicate its extracted podcast audio', async () => {
  const result = await enrichSubstackUrl(
    'https://lenny.substack.com/p/build-your-own-company-brain-the',
    {
      fetchImpl: async (url) =>
        response(
          {
            id: 214090220,
            slug: 'build-your-own-company-brain-the',
            title: 'Company brain',
            type: 'podcast',
            audience: 'everyone',
            body_html: '<p>Public body.</p>',
            podcast_upload_id: 'audio-duplicate',
            podcast_duration: 3024,
            video_upload_id: 'video-id',
            videoUpload: {
              id: 'video-id',
              duration: 3024,
              width: 1920,
              height: 1080,
              mux_playback_id: 'private',
            },
          },
          url,
        ),
    },
  );
  const payload = canonicalPayloadFromExtraction(result);
  assert.deepEqual(
    payload.media.map((item) => item.type),
    ['video'],
  );
  assert.equal(payload.media[0].width, 1920);
  assert.equal(JSON.stringify(payload).includes('mux'), false);
});

test('does not follow article API redirects to a local destination', async () => {
  const calls = [];
  const result = await enrichSubstackUrl(
    'https://lenny.substack.com/p/how-we-built-grok-bot-in-a-month',
    {
      fetchImpl: async (url) => {
        calls.push(url);
        return {
          status: 301,
          headers: {
            get: () =>
              'https://localhost.local/api/v1/posts/how-we-built-grok-bot-in-a-month',
          },
        };
      },
    },
  );
  assert.equal(calls.length, 1);
  assert.equal(result.warnings[0].code, 'INVALID_REDIRECT');
  assert.equal(result.warnings[0].retryable, false);
});

test('follows a publication domain redirect on the same article API path', async () => {
  const calls = [];
  const result = await enrichSubstackUrl(
    'https://lenny.substack.com/p/how-we-built-grok-bot-in-a-month',
    {
      fetchImpl: async (url) => {
        calls.push(url);
        if (calls.length === 1)
          return {
            status: 301,
            headers: {
              get: () =>
                'https://www.lennysnewsletter.com/api/v1/posts/how-we-built-grok-bot-in-a-month',
            },
          };
        return response(
          {
            id: 214070217,
            slug: 'how-we-built-grok-bot-in-a-month',
            title: 'A public podcast preview',
            audience: 'only_paid',
            truncated_body_text: 'Public preview',
            type: 'podcast',
            podcast_duration: 120,
          },
          url,
        );
      },
    },
  );
  assert.equal(calls.length, 2);
  assert.equal(result.content.title, 'A public podcast preview');
  assert.equal(result.media[0].type, 'audio');
});

test('resolves a home post through a verified custom publication page', async () => {
  const home = 'https://substack.com/home/post/p-183063799';
  const page = 'https://newsletter.systemdesign.one/p/ai-agents-explained';
  const result = await enrichSubstackUrl(home, {
    fetchImpl: async (url) => {
      if (url === home) return { status: 302, headers: { get: () => page } };
      if (url === page)
        return {
          ok: true,
          status: 200,
          url,
          headers: { get: () => null },
          text: async () => `<link rel="canonical" href="${page}">`,
        };
      return response(
        {
          id: 183063799,
          slug: 'ai-agents-explained',
          title: 'AI agents explained',
          audience: 'everyone',
          body_html: '<p>Public article.</p>',
        },
        url,
      );
    },
  });
  assert.equal(result.content.title, 'AI agents explained');
  assert.equal(result.content.body, 'Public article.');
  assert.equal(result.identity.platformItemId, 'post:183063799');
});

test('mismatched Note ID and unreachable chat finish with retryable issues', async () => {
  const mismatch = await enrichSubstackUrl(noteUrl, {
    fetchImpl: async (url) =>
      response({ item: { comment: { id: 999, body: 'Wrong item' } } }, url),
  });
  assert.equal(mismatch.warnings[0].code, 'SUBSTACK_PUBLIC_DATA_UNAVAILABLE');
  assert.equal(mismatch.content.body, '');
  const chat = await enrichSubstackUrl(
    'https://substack.com/chat/7127686/post/370835cb-1234-1234-1234-123456789abc',
    {
      fetchImpl: () => {
        throw new Error('must not fetch');
      },
    },
  );
  assert.equal(chat.warnings[0].code, 'SUBSTACK_PUBLIC_DATA_UNAVAILABLE');
  assert.equal(chat.warnings[0].retryable, true);
});

test('captures public chat text after its group URL redirect', async () => {
  const url =
    'https://substack.com/chat/9017472/post/84b16782-bfd0-4680-8492-f5acf09ee0a4';
  const canonical =
    'https://substack.com/chat/group/ad28cc23-5b53-48e0-8b56-9b3d00c9ddd1/post/84b16782-bfd0-4680-8492-f5acf09ee0a4';
  const result = await enrichSubstackUrl(url, {
    fetchImpl: async (requestUrl) =>
      requestUrl === url
        ? { status: 301, headers: { get: () => canonical } }
        : {
            ok: true,
            status: 200,
            url: canonical,
            headers: { get: () => null },
            text: async () =>
              `<link rel="canonical" href="${canonical}"><meta property="og:title" content="Ayushi in She Builds With AI"><meta property="og:description" content="Welcome to the group"><meta property="og:site_name" content="She Builds With AI">`,
          },
  });
  assert.equal(result.content.body, 'Welcome to the group');
  assert.equal(result.content.author, 'Ayushi');
  assert.equal(result.warnings[0].code, 'SUBSTACK_CHAT_REPLIES_GATED');
});

test('a temporary fetch failure keeps previously captured context without stale issues', () => {
  const previous = {
    content: { kind: 'chat_thread', text: 'Previously captured public text' },
    author: { name: 'Ayushi' },
    processing: { attempts: 1, issues: [{ code: 'OLD_ERROR' }] },
  };
  const payload = canonicalPayloadFromExtraction(
    {
      content: { kind: 'chat_thread', body: '' },
      warnings: [
        {
          code: 'SUBSTACK_PUBLIC_DATA_UNAVAILABLE',
          message: 'Retry later',
          retryable: true,
        },
      ],
    },
    previous,
  );
  assert.equal(payload.content.text, 'Previously captured public text');
  assert.equal(payload.author.name, 'Ayushi');
  assert.deepEqual(
    payload.processing.issues.map((entry) => entry.code),
    ['SUBSTACK_PUBLIC_DATA_UNAVAILABLE'],
  );
});
