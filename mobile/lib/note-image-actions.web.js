import * as Clipboard from 'expo-clipboard';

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

async function imageBlob(entry) {
  const { url, headers } = imageSource(entry);
  const response = await fetch(url, { headers });
  if (!response.ok) throw new Error('This image could not be downloaded.');
  return response.blob();
}

function blobAsBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new Error('This image could not be read.'));
    reader.readAsDataURL(blob);
  });
}

function imageExtension(blob) {
  return (
    {
      'image/avif': 'avif',
      'image/gif': 'gif',
      'image/heic': 'heic',
      'image/jpeg': 'jpg',
      'image/png': 'png',
      'image/webp': 'webp',
    }[blob.type] || 'jpg'
  );
}

export async function copyNoteImage(entry) {
  await Clipboard.setImageAsync(await blobAsBase64(await imageBlob(entry)));
}

export async function saveNoteImages(entries, onProgress = () => {}) {
  if (!entries.length) return { saved: 0, failed: 0 };
  let saved = 0;
  let failed = 0;
  for (const [index, entry] of entries.entries()) {
    try {
      const blob = await imageBlob(entry);
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = `saved-note-${index + 1}.${imageExtension(blob)}`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      saved += 1;
    } catch {
      failed += 1;
    }
    onProgress(index + 1, entries.length);
  }
  return { saved, failed };
}
