const ENGINE = 'apple_speech_transcriber';
const MAX_ITEM_TEXT_BYTES = 450_000;
const now = () => new Date().toISOString();

export function videoDownloadUrl(media, platform) {
  if (media?.type !== 'video' || !media.sourceUrl) return null;
  try {
    const url = new URL(media.sourceUrl);
    const host = url.hostname.toLowerCase();
    if (
      url.protocol !== 'https:' ||
      url.port ||
      !url.href.startsWith(`${url.origin}/`)
    )
      return null;
    const allowed = {
      twitter: (name) => name === 'video.twimg.com',
      instagram: (name) => /(^|\.)(cdninstagram\.com|fbcdn\.net)$/.test(name),
      threads: (name) => /(^|\.)(cdninstagram\.com|fbcdn\.net)$/.test(name),
      linkedin: (name) => name === 'dms.licdn.com',
      tiktok: (name) =>
        /(^|\.)(tiktok\.com|tiktokcdn\.com|tiktokcdn-us\.com|tiktokcdn-eu\.com|byteoversea\.com|ibytedtos\.com)$/.test(
          name,
        ),
    }[platform];
    return allowed?.(host) ? url.href : null;
  } catch {
    return null;
  }
}

export function enqueueVideoTranscription(payload, platform) {
  const media = payload?.media || [];
  if (
    payload?.transcript?.state === 'complete' ||
    media.some((entry) => entry.transcript?.text)
  ) {
    return payload;
  }
  const videos = media.flatMap((entry, media_index) =>
    entry.type === 'video'
      ? [
          {
            media_index,
            state: videoDownloadUrl(entry, platform) ? 'pending' : 'failed',
            text: '',
            error: null,
          },
        ]
      : [],
  );
  const state =
    videos.length === 0
      ? 'not_applicable'
      : videos.every((item) => item.state === 'failed')
        ? 'unavailable'
        : 'pending';
  return {
    ...payload,
    transcript: { state, engine: ENGINE, text: '', items: videos },
    jobs: {
      ...payload.jobs,
      transcription: { state, attempts: 0, updated_at: now(), error: null },
    },
  };
}

export function recoverVideoTranscription(payload) {
  if (payload?.jobs?.transcription?.state !== 'running') return payload;
  return {
    ...payload,
    transcript: {
      ...payload.transcript,
      state: 'pending',
      items: payload.transcript.items.map((item) =>
        item.state === 'running' ? { ...item, state: 'pending' } : item,
      ),
    },
    jobs: {
      ...payload.jobs,
      transcription: {
        ...payload.jobs.transcription,
        state: 'pending',
        updated_at: now(),
      },
    },
  };
}

export function claimVideoTranscription(payload) {
  if (payload?.jobs?.transcription?.state !== 'pending') return payload;
  return {
    ...payload,
    transcript: { ...payload.transcript, state: 'running' },
    jobs: {
      ...payload.jobs,
      transcription: {
        ...payload.jobs.transcription,
        state: 'running',
        attempts: (payload.jobs.transcription.attempts || 0) + 1,
        updated_at: now(),
        error: null,
      },
    },
  };
}

export function startVideoItem(payload, mediaIndex) {
  if (payload?.jobs?.transcription?.state !== 'running') return payload;
  return {
    ...payload,
    transcript: {
      ...payload.transcript,
      items: payload.transcript.items.map((item) =>
        item.media_index === mediaIndex && item.state === 'pending'
          ? { ...item, state: 'running' }
          : item,
      ),
    },
  };
}

export function finishVideoItem(payload, mediaIndex, result) {
  const usedBytes = payload.transcript.items.reduce(
    (sum, item) =>
      sum +
      (item.media_index === mediaIndex
        ? 0
        : new TextEncoder().encode(item.text).length),
    0,
  );
  const overLimit =
    result.text &&
    new TextEncoder().encode(result.text).length + usedBytes >
      MAX_ITEM_TEXT_BYTES;
  const outcome = overLimit
    ? {
        error: {
          code: 'transcript_limit',
          message: 'This transcript exceeds the saved-item limit.',
        },
      }
    : result;
  const items = payload.transcript.items.map((item) =>
    item.media_index !== mediaIndex
      ? item
      : {
          ...item,
          state: outcome.text ? 'complete' : 'failed',
          text: outcome.text || '',
          error: outcome.error || null,
          ...(result.telemetry ? { telemetry: result.telemetry } : {}),
        },
  );
  const complete = items.filter((item) => item.state === 'complete');
  const failed = items.filter((item) => item.state === 'failed');
  const done = complete.length + failed.length === items.length;
  const state = !done
    ? 'running'
    : complete.length === items.length
      ? 'complete'
      : complete.length
        ? 'partial'
        : 'failed';
  const text =
    complete.length === 1 && items.length === 1
      ? complete[0].text
      : complete
          .map((item) => `Video ${item.media_index + 1}\n${item.text}`)
          .join('\n\n');
  const media = payload.media.map((entry, index) =>
    index === mediaIndex && outcome.text
      ? {
          ...entry,
          transcript: { status: 'complete', text: outcome.text, segments: [] },
        }
      : entry,
  );
  return {
    ...payload,
    media,
    transcript: { ...payload.transcript, state, text, items },
    jobs: {
      ...payload.jobs,
      transcription: {
        ...payload.jobs.transcription,
        state,
        updated_at: now(),
        error: state === 'failed' ? failed[0]?.error : null,
      },
    },
  };
}

export function retryVideoTranscription(payload) {
  const items = payload?.transcript?.items?.map((item) =>
    item.state === 'failed' ? { ...item, state: 'pending', error: null } : item,
  );
  if (!items?.some((item) => item.state === 'pending')) return payload;
  return {
    ...payload,
    transcript: { ...payload.transcript, state: 'pending', items },
    jobs: {
      ...payload.jobs,
      transcription: {
        ...payload.jobs.transcription,
        state: 'pending',
        error: null,
        updated_at: now(),
      },
    },
  };
}
