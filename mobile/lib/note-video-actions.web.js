import { authenticatedFileSource } from './api';

function videoExtension(storagePath, contentType) {
  const fromPath = storagePath
    .match(/\.(mp4|m4v|mov|webm)$/i)?.[1]
    ?.toLowerCase();
  if (fromPath) return fromPath;
  return (
    { 'video/quicktime': 'mov', 'video/webm': 'webm', 'video/x-m4v': 'm4v' }[
      contentType
    ] || 'mp4'
  );
}

export async function saveNoteVideo(entry, itemId) {
  if (!entry?.storagePath)
    throw new Error('The video has not been stored yet.');
  const source = authenticatedFileSource(entry.storagePath);
  if (!source?.uri) throw new Error('This video is unavailable.');
  const response = await fetch(source.uri, { headers: source.headers || {} });
  if (!response.ok) throw new Error('This video could not be downloaded.');
  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = `saved-video-${itemId || Date.now()}.${videoExtension(entry.storagePath, blob.type)}`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  }
}
