import * as Clipboard from 'expo-clipboard';
import { File, Paths } from 'expo-file-system';
import { Asset, requestPermissionsAsync } from 'expo-media-library';

import { authenticatedFileSource } from './api';

function imageSource(entry) {
  const source = authenticatedFileSource(entry.storagePath, entry.sourceUrl);
  if (!source?.uri) throw new Error('This image is unavailable.');
  const url = new URL(source.uri);
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error('This image URL is not supported.');
  }
  return { url: url.toString(), headers: source.headers || {} };
}

function imageExtension(url) {
  const extension = new URL(url).pathname.match(
    /\.(jpe?g|png|webp|heic|gif)$/i,
  )?.[1];
  return extension || 'jpg';
}

async function nativeImageFile(entry) {
  const { url, headers } = imageSource(entry);
  const name = `saved-note-${Date.now()}-${Math.random().toString(36).slice(2)}.${imageExtension(url)}`;
  return File.downloadFileAsync(url, new File(Paths.cache, name), { headers });
}

export async function copyNoteImage(entry) {
  const file = await nativeImageFile(entry);
  try {
    await Clipboard.setImageAsync(await file.base64());
  } finally {
    try {
      file.delete();
    } catch {
      // Cached copies are disposable and can be cleaned by the OS later.
    }
  }
}

export async function saveNoteImages(entries, onProgress = () => {}) {
  if (!entries.length) return { saved: 0, failed: 0 };
  const permission = await requestPermissionsAsync(true, ['photo']);
  if (!permission.granted) {
    throw new Error('Allow Photos access in Settings to save images.');
  }
  let saved = 0;
  let failed = 0;
  for (const [index, entry] of entries.entries()) {
    let file;
    try {
      file = await nativeImageFile(entry);
      await Asset.create(file.uri);
      saved += 1;
    } catch {
      failed += 1;
    } finally {
      try {
        if (file?.exists) file.delete();
      } catch {
        // Saving succeeded even if temporary-file cleanup did not.
      }
      onProgress(index + 1, entries.length);
    }
  }
  return { saved, failed };
}
