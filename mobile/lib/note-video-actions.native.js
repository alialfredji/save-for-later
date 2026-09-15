import { File, Paths } from 'expo-file-system';
import { Asset, requestPermissionsAsync } from 'expo-media-library';

import { authenticatedFileSource } from './api';

function videoSource(entry) {
  if (!entry?.storagePath)
    throw new Error('The video has not been stored yet.');
  const source = authenticatedFileSource(entry.storagePath);
  if (!source?.uri) throw new Error('This video is unavailable.');
  return source;
}

function videoExtension(storagePath) {
  return (
    storagePath.match(/\.(mp4|m4v|mov|webm)$/i)?.[1]?.toLowerCase() || 'mp4'
  );
}

export async function saveNoteVideo(entry, itemId) {
  const permission = await requestPermissionsAsync(true, ['video']);
  if (!permission.granted)
    throw new Error('Allow Photos access in Settings to save videos.');
  const source = videoSource(entry);
  const name = `saved-video-${itemId || Date.now()}.${videoExtension(entry.storagePath)}`;
  const file = await File.downloadFileAsync(
    source.uri,
    new File(Paths.cache, name),
    { headers: source.headers || {}, idempotent: true },
  );
  try {
    await Asset.create(file.uri);
  } finally {
    try {
      if (file.exists) file.delete();
    } catch {
      // Saving succeeded even if temporary-file cleanup did not.
    }
  }
}
