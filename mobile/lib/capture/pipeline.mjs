import {
  canHandleYouTubeUrl,
  enrichYouTubeUrl,
  identifyYouTubeUrl,
} from './youtube/index.mjs';
import {
  canHandleInstagramUrl,
  enrichInstagramUrl,
  identifyInstagramUrl,
} from './instagram/index.mjs';
import {
  canHandleTikTokUrl,
  enrichTikTokUrl,
  identifyTikTokUrl,
} from './tiktok/index.mjs';
import {
  canHandleLinkedInUrl,
  enrichLinkedInUrl,
  identifyLinkedInUrl,
} from './linkedin/index.mjs';
import {
  canHandleThreadsUrl,
  enrichThreadsUrl,
  identifyThreadsUrl,
} from './threads/index.mjs';
import {
  canHandleTwitterUrl,
  enrichTwitterUrl,
  identifyTwitterUrl,
} from './twitter/index.mjs';
import {
  canHandleSubstackUrl,
  enrichSubstackUrl,
  identifySubstackUrl,
} from './substack/index.mjs';
import { canonicalPayloadFromExtraction } from '../saved-item.mjs';
import {
  canHandleRedditUrl,
  enrichRedditUrl,
  identifyRedditUrl,
} from './reddit/index.mjs';
import { enqueueVideoTranscription } from '../video-transcription-state.mjs';
import { rawExtractionFromResult } from './raw-extraction.mjs';

const adapters = [
  {
    platform: 'reddit',
    source: 'Reddit',
    version: 'reddit-v1',
    canHandle: canHandleRedditUrl,
    identify: identifyRedditUrl,
    enrich: enrichRedditUrl,
  },
  {
    platform: 'substack',
    source: 'Substack',
    version: 'substack-v1',
    canHandle: canHandleSubstackUrl,
    identify: identifySubstackUrl,
    enrich: (url, options) =>
      enrichSubstackUrl(url, {
        ...options,
        fetchImpl: options?.substackFetchImpl || options?.fetchImpl,
      }),
  },
  {
    platform: 'instagram',
    source: 'Instagram',
    version: 'instagram-v1',
    canHandle: canHandleInstagramUrl,
    identify: identifyInstagramUrl,
    enrich: enrichInstagramUrl,
  },
  {
    platform: 'tiktok',
    source: 'TikTok',
    version: 'tiktok-v1',
    canHandle: canHandleTikTokUrl,
    identify: identifyTikTokUrl,
    enrich: enrichTikTokUrl,
  },
  {
    platform: 'linkedin',
    source: 'LinkedIn',
    version: 'linkedin-v1',
    canHandle: canHandleLinkedInUrl,
    identify: identifyLinkedInUrl,
    enrich: enrichLinkedInUrl,
  },
  {
    platform: 'threads',
    source: 'Threads',
    version: 'threads-v1',
    canHandle: canHandleThreadsUrl,
    identify: identifyThreadsUrl,
    enrich: enrichThreadsUrl,
  },
  {
    platform: 'twitter',
    source: 'X',
    version: 'twitter-v1',
    canHandle: canHandleTwitterUrl,
    identify: identifyTwitterUrl,
    enrich: enrichTwitterUrl,
  },
];

function adapterForUrl(url) {
  return adapters.find((adapter) => adapter.canHandle(url));
}

function identifyCaptureUrl(url) {
  const adapter = adapterForUrl(url);
  return adapter ? adapter.identify(url) : identifyYouTubeUrl(url);
}

function canHandleCaptureUrl(url) {
  return canHandleYouTubeUrl(url) || Boolean(adapterForUrl(url));
}

export function parseCaptureUrl(value) {
  const match = String(value || '').match(/https:\/\/[^\s]+/i);
  if (!match) return null;
  const candidate = match[0].replace(/[),.;\]}]+$/g, '');
  try {
    const url = new URL(candidate);
    return url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.port
      ? candidate
      : null;
  } catch {
    return null;
  }
}

const EXTRACTOR_VERSION = 'youtube-v1';

function now() {
  return new Date().toISOString();
}

function errorDetails(error) {
  return {
    code: error?.code || 'capture_enrichment_failed',
    message: error?.message || String(error),
  };
}

export function prepareCapturePayload(payload) {
  const submittedUrl =
    payload?.capture?.submitted_url || payload?.submitted_url;
  if (!submittedUrl || !canHandleCaptureUrl(submittedUrl)) {
    return payload;
  }

  const identity = identifyCaptureUrl(submittedUrl);
  return {
    ...payload,
    version: 2,
    identity,
    content: payload.content || null,
    media: payload.media || [],
    relations: payload.relations || [],
    transcript:
      payload.transcript ||
      (identity.platform === 'youtube' && identity.objectType === 'post'
        ? {
            state: 'not_applicable',
            reason: 'community_post_has_no_root_transcript',
          }
        : { state: 'pending' }),
    jobs: {
      ...payload.jobs,
      enrichment: payload.jobs?.enrichment || {
        state: 'pending',
        attempts: 0,
        extractor_version:
          adapters.find((adapter) => adapter.platform === identity.platform)
            ?.version || EXTRACTOR_VERSION,
        updated_at: now(),
      },
    },
  };
}

export function buildManualCapture(value) {
  const submittedUrl = parseCaptureUrl(value);
  if (!submittedUrl) {
    return null;
  }
  const capturedAt = now();
  const source =
    adapterForUrl(submittedUrl)?.source ||
    (canHandleYouTubeUrl(submittedUrl) ? 'YouTube' : 'Web');
  const annotation = String(value || '')
    .replace(submittedUrl, '')
    .trim();
  return prepareCapturePayload({
    kind: 'share_capture',
    version: 2,
    text: `Share capture · ${source}\n${submittedUrl}`,
    source,
    captured_at: capturedAt,
    submitted_url: submittedUrl,
    comment: annotation,
    capture: {
      submitted_url: submittedUrl,
      captured_at: capturedAt,
      method: 'manual_url',
    },
  });
}

export function buildManualYouTubeCapture(value) {
  return canHandleYouTubeUrl(value) ? buildManualCapture(value) : null;
}

export function isPendingCaptureItem(item) {
  const job = item?.payload?.jobs?.enrichment;
  if (item?._capture) {
    return (
      ['youtube', ...adapters.map((adapter) => adapter.platform)].includes(
        item._capture.identity?.platform,
      ) && ['pending', 'running'].includes(item._capture.state)
    );
  }
  return (
    item?.payload?.kind === 'share_capture' &&
    ['youtube', ...adapters.map((adapter) => adapter.platform)].includes(
      item?.payload?.identity?.platform,
    ) &&
    (job?.state === 'pending' || job?.state === 'running')
  );
}

function displayText(payload, result) {
  const type = {
    post: 'YouTube post',
    short: 'YouTube Short',
    video: 'YouTube video',
  }[payload.identity.objectType];
  return [
    payload.identity.platform === 'youtube'
      ? type
      : `${adapters.find((adapter) => adapter.platform === payload.identity.platform)?.source || payload.identity.platform} ${result.identity.objectType}`,
    result.content?.title,
    result.content?.author ? `By ${result.content.author}` : null,
    payload.capture?.submitted_url || payload.submitted_url,
  ]
    .filter(Boolean)
    .join('\n');
}

async function enrichRelatedItems(relations, options) {
  const supported = (relations || [])
    .filter(
      (relation) =>
        relation.platform === 'youtube' &&
        relation.type === 'linked_video' &&
        relation.canonicalUrl,
    )
    .slice(0, 3);

  return await Promise.all(
    supported.map(async (relation) => {
      try {
        const result = await enrichYouTubeUrl(relation.canonicalUrl, options);
        return {
          relation,
          state: 'complete',
          identity: result.identity,
          content: result.content,
          media: result.media,
          transcript: result.transcript,
          chapters: result.chapters || [],
          extractor: result.extractor,
        };
      } catch (error) {
        return {
          relation,
          state: 'failed',
          error: errorDetails(error),
        };
      }
    }),
  );
}

export async function runCaptureEnrichment(item, updateItem, options = {}) {
  if (!isPendingCaptureItem(item)) {
    return item;
  }

  if (item._capture) {
    const runningItem = await updateItem(item, {
      processStatus: 'processing',
      _capture: {
        ...item._capture,
        state: 'running',
        attempts: (item._capture.attempts || 0) + 1,
      },
    });
    try {
      const adapter = adapters.find(
        (candidate) =>
          candidate.platform === runningItem._capture.identity?.platform,
      );
      const result = await (adapter?.enrich || enrichYouTubeUrl)(
        runningItem.sourceUrl || runningItem._capture.sourceUrl,
        options,
      );
      const partial = Boolean(
        result.processStatus === 'partial' ||
        result.warnings?.length ||
        result.transcript?.state === 'failed',
      );
      return await updateItem(runningItem, {
        platform: result.identity?.platform || runningItem.platform,
        canonicalUrl:
          result.resolvedUrl ||
          result.identity?.canonicalUrl ||
          runningItem.canonicalUrl,
        platformItemId:
          result.identity?.platformItemId ||
          result.identity?.objectId ||
          runningItem.platformItemId,
        processStatus: partial ? 'partial' : 'complete',
        payload: enqueueVideoTranscription(
          result.payload
            ? {
                ...result.payload,
                processing: {
                  ...result.payload.processing,
                  attempts: (runningItem.payload.processing?.attempts || 0) + 1,
                },
              }
            : canonicalPayloadFromExtraction(result, runningItem.payload),
          result.identity?.platform || runningItem.platform,
        ),
        _rawExtraction: rawExtractionFromResult(
          result,
          runningItem.sourceUrl || runningItem._capture.sourceUrl,
        ),
        _capture: {
          ...runningItem._capture,
          state: partial ? 'partial' : 'complete',
        },
      });
    } catch (error) {
      await updateItem(runningItem, {
        processStatus: 'failed',
        _rawExtraction: error.rawSources
          ? rawExtractionFromResult(
              {
                identity: runningItem._capture.identity,
                rawSources: error.rawSources,
                extractor: error.extractor,
              },
              runningItem.sourceUrl || runningItem._capture.sourceUrl,
            )
          : undefined,
        payload: {
          ...runningItem.payload,
          processing: {
            ...runningItem.payload.processing,
            processorVersion: 1,
            attempts: runningItem._capture.attempts,
            lastAttemptAt: now(),
            issues: [
              ...(runningItem.payload.processing?.issues || []),
              { stage: 'extraction', ...errorDetails(error), retryable: true },
            ],
          },
        },
        _capture: { ...runningItem._capture, state: 'failed' },
      });
      throw error;
    }
  }

  const startedAt = now();
  const currentJob = item.payload.jobs.enrichment;
  const runningPayload = {
    ...item.payload,
    jobs: {
      ...item.payload.jobs,
      enrichment: {
        ...currentJob,
        state: 'running',
        attempts: (currentJob.attempts || 0) + 1,
        error: null,
        updated_at: startedAt,
      },
    },
  };
  const runningItem = await updateItem(item, { payload: runningPayload });

  try {
    const enrich =
      adapters.find(
        (adapter) => adapter.platform === runningPayload.identity.platform,
      )?.enrich || enrichYouTubeUrl;
    const result = await enrich(
      runningPayload.capture?.submitted_url || runningPayload.submitted_url,
      options,
    );
    const relatedItems =
      result.relatedItems ||
      (await enrichRelatedItems(result.relations, options));
    const completedPayload = {
      ...runningPayload,
      text: displayText(runningPayload, result),
      identity: result.identity,
      resolved_url: result.resolvedUrl,
      content: result.content,
      media: result.media,
      relations: result.relations,
      related_items: relatedItems,
      conversation: result.conversation || null,
      transcript: result.transcript,
      chapters: result.chapters || [],
      extractor: result.extractor,
      warnings: result.warnings || [],
      jobs: {
        ...runningPayload.jobs,
        enrichment: {
          ...runningPayload.jobs.enrichment,
          state: result.transcript?.state === 'failed' ? 'partial' : 'complete',
          updated_at: now(),
          completed_at: now(),
        },
      },
    };
    return await updateItem(runningItem, { payload: completedPayload });
  } catch (error) {
    const failedPayload = {
      ...runningPayload,
      jobs: {
        ...runningPayload.jobs,
        enrichment: {
          ...runningPayload.jobs.enrichment,
          state: 'failed',
          error: errorDetails(error),
          updated_at: now(),
        },
      },
    };
    await updateItem(runningItem, { payload: failedPayload });
    throw error;
  }
}

export function retryCapturePayload(payload) {
  if (
    !['youtube', ...adapters.map((adapter) => adapter.platform)].includes(
      payload?.identity?.platform,
    )
  ) {
    return payload;
  }
  return {
    ...payload,
    jobs: {
      ...payload.jobs,
      enrichment: {
        ...payload.jobs?.enrichment,
        state: 'pending',
        error: null,
        updated_at: now(),
      },
    },
  };
}

export async function refreshCaptureMedia(item, options = {}) {
  const adapter = adapters.find(
    (candidate) => candidate.platform === item.platform,
  );
  const enrich =
    adapter?.enrich || (item.platform === 'youtube' ? enrichYouTubeUrl : null);
  if (!enrich) return [];
  const result = await enrich(item.sourceUrl, options);
  return canonicalPayloadFromExtraction(result, item.payload).media || [];
}
