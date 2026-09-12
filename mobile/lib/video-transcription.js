import { Directory, File, Paths } from 'expo-file-system';
import { ExpoSpeechRecognitionModule } from 'expo-speech-recognition';

import VideoSpeech from '../modules/video-speech';
import { videoDownloadUrl } from './video-transcription-state.mjs';

const configuredMaxBytes = Number(process.env.EXPO_PUBLIC_MAX_VIDEO_BYTES);
const MAX_BYTES =
  configuredMaxBytes > 0 && configuredMaxBytes <= 2 * 1024 * 1024 * 1024
    ? configuredMaxBytes
    : 1024 * 1024 * 1024;
const MIN_FREE_BYTES = 128 * 1024 * 1024;
const CACHE_NAME = 'saved-video-transcription';
let currentDownload;

const languages = {
  ar: 'ar-SA',
  de: 'de-DE',
  en: 'en-US',
  es: 'es-ES',
  fr: 'fr-FR',
  hi: 'hi-IN',
  it: 'it-IT',
  pt: 'pt-BR',
  sv: 'sv-SE',
};

function localeFor(language) {
  const value = String(language || 'en').replace('_', '-');
  return value.includes('-') ? value : languages[value.toLowerCase()] || value;
}

function safeError(code, message) {
  return { code, message };
}

export function transcriptionError(error) {
  const message = String(error?.message || 'Video transcription failed');
  if (/Unsupported video download URL/i.test(message))
    return safeError(
      'missing_media',
      'This platform did not provide downloadable video.',
    );
  if (/401|403|expired|unauthorized/i.test(message))
    return safeError(
      'expired_media',
      'The video link expired. Try again to refresh it.',
    );
  if (/permission|authoriz/i.test(message))
    return safeError(
      'speech_permission',
      'Allow Speech Recognition in iPhone Settings, then try again.',
    );
  if (/iOS 26|unavailable|not supported/i.test(message))
    return safeError(
      'unsupported_device',
      'On-device video transcription requires iOS 26 and a supported language.',
    );
  if (/audio track|could not be opened/i.test(message))
    return safeError(
      'no_audio_track',
      'This video has no supported audio track.',
    );
  if (/no speech was recognized/i.test(message))
    return safeError('no_speech', 'No speech was recognized in this video.');
  if (/storage|disk space/i.test(message))
    return safeError(
      'insufficient_storage',
      'Free up iPhone storage, then try again.',
    );
  if (/size limit/i.test(message))
    return safeError(
      'video_too_large',
      'This video exceeds the download size limit.',
    );
  if (/abort|cancel/i.test(message))
    return safeError('cancelled', 'Transcription was interrupted.');
  if (/timed out/i.test(message))
    return safeError(
      'download_timeout',
      'The video download timed out. Try again.',
    );
  return safeError(
    'transcription_failed',
    'Video transcription failed. Try again.',
  );
}

function directory() {
  const cache = new Directory(Paths.cache, CACHE_NAME);
  cache.create({ idempotent: true, intermediates: true });
  return cache;
}

export function sweepVideoCache() {
  const cache = directory();
  for (const entry of cache.list()) entry.delete();
}

export function cancelVideoTranscription() {
  currentDownload?.abort();
  VideoSpeech.cancel();
}

async function checkedUrl(sourceUrl, platform, signal) {
  let current = videoDownloadUrl({ type: 'video', sourceUrl }, platform);
  if (!current) throw new Error('Unsupported video download URL');
  if (Paths.availableDiskSpace < MIN_FREE_BYTES)
    throw new Error('Insufficient disk space');
  for (let hop = 0; hop < 4; hop += 1) {
    const response = await fetch(current, {
      method: 'HEAD',
      redirect: 'manual',
      signal,
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      current = videoDownloadUrl(
        { type: 'video', sourceUrl: new URL(location, current).href },
        platform,
      );
      if (!current) throw new Error('Unsafe video redirect');
      continue;
    }
    if (!response.ok)
      throw new Error(`Video download returned ${response.status}`);
    const length = Number(response.headers.get('content-length'));
    if (length > MAX_BYTES)
      throw new Error('Video exceeds the download size limit');
    if (length && Paths.availableDiskSpace < length + MIN_FREE_BYTES)
      throw new Error('Insufficient disk space');
    const type = response.headers.get('content-type') || '';
    if (type && !/^(video\/|application\/octet-stream)/i.test(type))
      throw new Error('Unsupported video content type');
    return current;
  }
  throw new Error('Too many video redirects');
}

export async function transcribeVideo(
  media,
  platform,
  itemId,
  mediaIndex,
  language,
) {
  if (!VideoSpeech.isAvailable())
    throw new Error('On-device video transcription requires iOS 26.');
  const permission =
    await ExpoSpeechRecognitionModule.requestSpeechRecognizerPermissionsAsync();
  if (!permission.granted)
    throw new Error('Speech recognition permission was denied.');
  const controller = new AbortController();
  currentDownload = controller;
  let timedOut = false;
  let exceededLimit = false;
  let lowStorage = false;
  let timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 15_000);
  const started = Date.now();
  const safeId =
    String(itemId)
      .replace(/[^a-z0-9-]/gi, '')
      .slice(0, 48) || 'item';
  const file = new File(directory(), `${safeId}-${mediaIndex}.mp4`);
  try {
    const url = await checkedUrl(media.sourceUrl, platform, controller.signal);
    clearTimeout(timeout);
    timeout = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 30 * 60_000);
    const downloadStarted = Date.now();
    const downloaded = await File.downloadFileAsync(url, file, {
      idempotent: true,
      signal: controller.signal,
      onProgress: ({ bytesWritten }) => {
        exceededLimit = bytesWritten > MAX_BYTES;
        lowStorage = Paths.availableDiskSpace < MIN_FREE_BYTES;
        if (exceededLimit || lowStorage) controller.abort();
      },
    });
    if (!downloaded.exists || !downloaded.size)
      throw new Error('Empty video download');
    if (downloaded.size > MAX_BYTES)
      throw new Error('Video exceeds the download size limit');
    const download_ms = Date.now() - downloadStarted;
    clearTimeout(timeout);
    currentDownload = null;
    const recognitionStarted = Date.now();
    const text = await VideoSpeech.transcribeFile(
      downloaded.uri,
      localeFor(language),
    );
    return {
      text,
      telemetry: {
        bytes: downloaded.size,
        download_ms,
        recognition_ms: Date.now() - recognitionStarted,
        total_ms: Date.now() - started,
      },
    };
  } catch (error) {
    if (timedOut) throw new Error('Video download timed out');
    if (exceededLimit) throw new Error('Video exceeds the download size limit');
    if (lowStorage) throw new Error('Insufficient disk space');
    throw error;
  } finally {
    clearTimeout(timeout);
    currentDownload = null;
    if (file.exists) file.delete();
  }
}
