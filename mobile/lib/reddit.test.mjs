import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canHandleRedditUrl,
  identifyRedditUrl,
} from './capture/reddit/index.mjs';
import {
  buildManualCapture,
  isPendingCaptureItem,
  retryCapturePayload,
  runCaptureEnrichment,
} from './capture/pipeline.mjs';
import { buildShareCapture } from './share-capture.js';
import { normalizeSavedItem } from './saved-item.mjs';

const fixtures = [
  ['https://www.reddit.com/r/ClaudeCode/s/5caBDzUHbo', null],
  ['https://www.reddit.com/r/GithubCopilot/s/70OVVNYndy', null],
  ['https://www.reddit.com/r/hiking/s/FH7wzYq3zk', null],
  ['https://www.reddit.com/r/ClaudeAI/s/MSyrP8TQTx', null],
  ['https://redd.it/1WBC03F?utm_source=share', '1wbc03f'],
  [
    'https://old.reddit.com/r/ClaudeCode/comments/1wbc03f/a_slug/commentid/?share_id=secret',
    '1wbc03f',
  ],
  ['https://new.reddit.com/comments/1wbc03f/', '1wbc03f'],
];

test('recognizes post URLs without mistaking share tokens for post IDs', () => {
  for (const [url, postId] of fixtures) {
    assert.equal(canHandleRedditUrl(url), true);
    const identity = identifyRedditUrl(url);
    assert.equal(identity.sourceUrl, url);
    assert.equal(identity.platformItemId, postId);
    assert.equal(
      identity.canonicalUrl,
      postId ? `https://www.reddit.com/comments/${postId}/` : null,
    );
  }
  for (const url of [
    'https://reddit.com.evil.test/comments/abc123',
    'http://reddit.com/comments/abc123',
    'https://user:pass@reddit.com/comments/abc123',
    'https://reddit.com:444/comments/abc123',
    'https://reddit.com/r/hiking/',
    'https://reddit.com/user/someone/',
    'https://redd.it/not_a_post',
  ]) {
    assert.equal(canHandleRedditUrl(url), false, url);
  }
});

test('paste and share save immediately; enrichment only replaces processor-owned fields', async () => {
  const url = fixtures[0][0];
  const manual = normalizeSavedItem({
    payload: buildManualCapture(url),
    annotation: 'my note',
    tags: ['keep'],
  });
  const shared = normalizeSavedItem({
    payload: buildShareCapture({
      sharedPayloads: [{ value: url }],
      resolvedSharedPayloads: [],
      error: null,
    }),
  });
  assert.equal(manual.processStatus, 'pending');
  assert.equal(manual.canonicalUrl, null);
  assert.equal(shared.processStatus, 'pending');
  assert.equal(shared.sourceUrl, url);
  const payload = {
    schemaVersion: 1,
    content: { text: 'Title\n\nBody' },
    comments: {
      status: 'partial',
      capturedCount: 1,
      reportedCount: 2,
      truncated: true,
      items: [
        { id: 'c1', parentId: null, text: 'Public comment', position: 0 },
      ],
    },
    processing: {
      processorVersion: 1,
      attempts: 1,
      issues: [
        {
          stage: 'comments',
          code: 'REDDIT_THREAD_TRUNCATED',
          message: 'Limit',
          retryable: false,
        },
      ],
    },
  };
  const updated = await runCaptureEnrichment(
    manual,
    async (item, change) => ({ ...item, ...change }),
    {
      redditCapture: async (received) => {
        assert.equal(received, url);
        return {
          identity: {
            platform: 'reddit',
            platformItemId: '1wbc03f',
            canonicalUrl: 'https://www.reddit.com/comments/1wbc03f/',
          },
          processStatus: 'partial',
          payload,
        };
      },
    },
  );
  assert.equal(updated.processStatus, 'partial');
  assert.equal(updated.platformItemId, '1wbc03f');
  assert.equal(updated.sourceUrl, url);
  assert.equal(updated.annotation, 'my note');
  assert.deepEqual(updated.tags, ['keep']);
  assert.deepEqual(updated.payload.content, payload.content);
  assert.deepEqual(updated.payload.comments, payload.comments);
  assert.deepEqual(updated.payload.processing, payload.processing);
  assert.equal(updated.payload.transcript.state, 'not_applicable');
});

test('failed capture remains retryable with the original receipt', async () => {
  const url = fixtures[1][0];
  let item = normalizeSavedItem({ payload: buildManualCapture(url) });
  await assert.rejects(() =>
    runCaptureEnrichment(
      item,
      async (current, change) => {
        item = { ...current, ...change };
        return item;
      },
      {
        redditCapture: async () => {
          throw new Error('API unavailable');
        },
      },
    ),
  );
  assert.equal(item.sourceUrl, url);
  assert.equal(item.processStatus, 'failed');
  assert.equal(
    retryCapturePayload(buildManualCapture(url)).jobs.enrichment.state,
    'pending',
  );
});

test('a cloud-restored canonical Reddit item can resume after retry', () => {
  const item = normalizeSavedItem({
    itemType: 'social',
    platform: 'reddit',
    sourceUrl: fixtures[0][0],
    processStatus: 'pending',
    payload: { schemaVersion: 1 },
  });
  assert.equal(item._capture.identity.platform, 'reddit');
  assert.equal(isPendingCaptureItem(item), true);
});
