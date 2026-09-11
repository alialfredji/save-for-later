import {
  canHandleYouTubeUrl,
  enrichYouTubeUrl,
  identifyYouTubeUrl,
} from './youtube/index.mjs';
import {
  canHandleLinkedInUrl,
  enrichLinkedInUrl,
  identifyLinkedInUrl,
} from './linkedin/index.mjs';

const providers = [
  {
    name: 'YouTube',
    platform: 'youtube',
    canHandle: canHandleYouTubeUrl,
    identify: identifyYouTubeUrl,
    enrich: enrichYouTubeUrl,
  },
  {
    name: 'LinkedIn',
    platform: 'linkedin',
    canHandle: canHandleLinkedInUrl,
    identify: identifyLinkedInUrl,
    enrich: enrichLinkedInUrl,
  },
];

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
  const provider = providers.find((candidate) =>
    candidate.canHandle(submittedUrl),
  );
  if (!provider) {
    return payload;
  }

  const identity = provider.identify(submittedUrl);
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
        extractor_version: `${provider.platform}-v1`,
        updated_at: now(),
      },
    },
  };
}

export function buildManualCapture(value) {
  const submittedUrl = String(value || '').trim();
  const provider = providers.find((candidate) =>
    candidate.canHandle(submittedUrl),
  );
  if (!provider) {
    return null;
  }
  const capturedAt = now();
  return prepareCapturePayload({
    kind: 'share_capture',
    version: 2,
    text: `Share capture · ${provider.name}\n${submittedUrl}`,
    source: provider.name,
    captured_at: capturedAt,
    submitted_url: submittedUrl,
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
  return (
    item?.payload?.kind === 'share_capture' &&
    providers.some(
      (provider) => provider.platform === item?.payload?.identity?.platform,
    ) &&
    (job?.state === 'pending' || job?.state === 'running')
  );
}

function displayText(payload, result) {
  const type =
    payload.identity.platform === 'linkedin'
      ? `LinkedIn ${payload.identity.objectType}`
      : {
          post: 'YouTube post',
          short: 'YouTube Short',
          video: 'YouTube video',
        }[payload.identity.objectType];
  return [
    type,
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
    const provider = providers.find(
      (candidate) => candidate.platform === runningPayload.identity.platform,
    );
    const result = await provider.enrich(
      runningPayload.capture?.submitted_url || runningPayload.submitted_url,
      options,
    );
    const relatedItems = await enrichRelatedItems(result.relations, options);
    const completedPayload = {
      ...runningPayload,
      text: displayText(runningPayload, result),
      identity: result.identity,
      resolved_url: result.resolvedUrl,
      content: result.content,
      media: result.media,
      relations: result.relations,
      related_items: relatedItems,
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
    !providers.some(
      (provider) => provider.platform === payload?.identity?.platform,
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
