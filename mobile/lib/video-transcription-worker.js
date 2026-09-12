import { refreshCaptureMedia } from './capture/pipeline.mjs';
import {
  cancelVideoTranscription,
  sweepVideoCache,
  transcribeVideo,
  transcriptionError,
} from './video-transcription';
import {
  claimVideoTranscription,
  finishVideoItem,
  recoverVideoTranscription,
  startVideoItem,
  videoDownloadUrl,
} from './video-transcription-state.mjs';

let busy = false;
let active = true;

export function setVideoWorkerActive(nextActive) {
  active = nextActive;
  if (!active) cancelVideoTranscription();
}

export async function recoverVideoJobs(items, updateItem) {
  sweepVideoCache();
  for (const item of items) {
    const payload = recoverVideoTranscription(item.payload);
    if (payload !== item.payload) await updateItem(item, { payload });
  }
}

export async function processVideoJobs(items, updateItem) {
  if (busy || !active) return;
  const candidate = items.find(
    (item) =>
      item.payload?.jobs?.transcription?.state === 'pending' &&
      item._capture?.state !== 'running',
  );
  if (!candidate) return;
  busy = true;
  let item = candidate;
  try {
    item = await updateItem(item, {
      payload: claimVideoTranscription(item.payload),
    });
    for (const part of item.payload.transcript.items) {
      if (!active) break;
      if (part.state !== 'pending') continue;
      const mediaIndex = part.media_index;
      item = await updateItem(item, {
        payload: startVideoItem(item.payload, mediaIndex),
      });
      const started = Date.now();
      let media = item.payload.media[mediaIndex];
      let result;
      try {
        if (!videoDownloadUrl(media, item.platform))
          throw new Error('Unsupported video download URL');
        result = await transcribeVideo(
          media,
          item.platform,
          item._localId,
          mediaIndex,
          item.payload.content?.language,
        );
      } catch (error) {
        let safe = transcriptionError(error);
        if (['expired_media', 'missing_media'].includes(safe.code) && active) {
          try {
            const freshMedia = await refreshCaptureMedia(item);
            const fresh = freshMedia[mediaIndex];
            if (videoDownloadUrl(fresh, item.platform)) {
              media = fresh;
              item = await updateItem(item, {
                payload: {
                  ...item.payload,
                  media: item.payload.media.map((entry, index) =>
                    index === mediaIndex
                      ? { ...entry, sourceUrl: fresh.sourceUrl }
                      : entry,
                  ),
                },
              });
              result = await transcribeVideo(
                media,
                item.platform,
                item._localId,
                mediaIndex,
                item.payload.content?.language,
              );
            }
          } catch (retryError) {
            safe = transcriptionError(retryError);
          }
        }
        if (!result) {
          result = {
            error: safe,
            telemetry: {
              bytes: 0,
              download_ms: 0,
              recognition_ms: 0,
              total_ms: Date.now() - started,
            },
          };
        }
      }
      if (!active) break;
      item = await updateItem(item, {
        payload: finishVideoItem(item.payload, mediaIndex, result),
      });
    }
    if (!active)
      await updateItem(item, {
        payload: recoverVideoTranscription(item.payload),
      });
  } finally {
    busy = false;
  }
}
