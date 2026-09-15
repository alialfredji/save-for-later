export class VideoDownloadCancelledError extends Error {}

const pause = (milliseconds) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

export async function prepareVideoDownload({
  savedItemId,
  video,
  start,
  status,
  refresh,
  onState = () => {},
  wait = pause,
  shouldContinue = () => true,
  maxPolls = 180,
}) {
  let currentVideo = video;
  let refreshed = false;
  let download = currentVideo.storagePath
    ? { status: 'complete', storagePath: currentVideo.storagePath }
    : await start(savedItemId, currentVideo.id);
  for (
    let attempt = 0;
    attempt < maxPolls && download.status !== 'complete';
    attempt += 1
  ) {
    if (!shouldContinue()) throw new VideoDownloadCancelledError();
    if (download.status === 'failed') {
      if (download.refreshRequired && !refreshed && refresh) {
        onState('refreshing');
        currentVideo = await refresh(currentVideo.id);
        refreshed = true;
        download = await start(savedItemId, currentVideo.id);
        continue;
      }
      throw new Error(
        download.error?.message || 'The video could not be prepared.',
      );
    }
    onState('preparing');
    await wait(1000);
    if (!shouldContinue()) throw new VideoDownloadCancelledError();
    download = await status(savedItemId, currentVideo.id);
  }
  if (download.status !== 'complete' || !download.storagePath)
    throw new Error(
      'The video is still being prepared. Please try again shortly.',
    );
  return { ...currentVideo, storagePath: download.storagePath };
}
