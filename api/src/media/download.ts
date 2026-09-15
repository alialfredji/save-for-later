import { createHash, randomUUID } from 'node:crypto';
import { promises as dns } from 'node:dns';
import { mkdir, open, rename, unlink, writeFile } from 'node:fs/promises';
import { isIP, type LookupFunction } from 'node:net';
import { dirname, join } from 'node:path';
import { fileTypeFromBuffer } from 'file-type';
import ipaddr from 'ipaddr.js';
import { Agent, fetch } from 'undici';

const extensions = new Map([
  ['image/jpeg', 'jpg'], ['image/png', 'png'], ['image/webp', 'webp'], ['image/gif', 'gif'], ['image/avif', 'avif'],
]);
const videoExtensions = new Map([
  ['video/mp4', 'mp4'], ['video/x-m4v', 'm4v'], ['video/quicktime', 'mov'], ['video/webm', 'webm'],
]);

export async function storeImage(data: Buffer, declaredType: string, mediaRoot: string) {
  const detected = await fileTypeFromBuffer(data);
  const extension = detected && extensions.get(detected.mime);
  if (!extension || declaredType !== detected?.mime) {
    throw new DownloadError('INVALID_MEDIA_TYPE', 'Image type does not match its contents', false);
  }
  const checksum = createHash('sha256').update(data).digest('hex');
  const storagePath = `sha256/${checksum.slice(0, 2)}/${checksum}.${extension}`;
  const destination = join(mediaRoot, storagePath);
  const temporary = join(mediaRoot, '.tmp', randomUUID());
  await mkdir(dirname(destination), { recursive: true });
  await mkdir(dirname(temporary), { recursive: true });
  await writeFile(temporary, data, { flag: 'wx', mode: 0o600 });
  try { await rename(temporary, destination); } catch (error: any) {
    await unlink(temporary).catch(() => undefined);
    if (error?.code !== 'EEXIST') throw error;
  }
  return { storagePath, checksum, contentType: detected.mime, bytes: data.length };
}

export class DownloadError extends Error {
  constructor(public code: string, message: string, public retryable: boolean, public causeCode?: string) { super(message); }
}

type PinnedAddress = { address: string; family: 4 | 6 };

export function createPinnedLookup(addresses: PinnedAddress[]): LookupFunction {
  if (addresses.length === 0) throw new Error('At least one validated address is required');
  return ((_hostname, options, callback) => {
    if (options.all) {
      callback(null, addresses);
      return;
    }
    const selected = addresses[0]!;
    callback(null, selected.address, selected.family);
  }) as LookupFunction;
}

export function safeNetworkCauseCode(error: unknown) {
  let current = error;
  for (let depth = 0; depth < 5 && current && typeof current === 'object'; depth += 1) {
    const { cause, code } = current as { cause?: unknown; code?: unknown };
    if (typeof code === 'string' && /^[A-Z][A-Z0-9_]{1,63}$/.test(code)) return code;
    current = cause;
  }
  return undefined;
}

function isPublicAddress(address: string) {
  try {
    const parsed = ipaddr.process(address);
    return parsed.range() === 'unicast';
  } catch { return false; }
}

export async function validateRemoteUrl(value: string) {
  let url: URL;
  try { url = new URL(value); } catch { throw new DownloadError('INVALID_MEDIA_URL', 'Media URL is invalid', false); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new DownloadError('UNSAFE_MEDIA_URL', 'Media URL protocol or credentials are not allowed', false);
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  const results = isIP(hostname) ? [{ address: hostname, family: isIP(hostname) }] : await dns.lookup(hostname, { all: true, verbatim: true });
  if (!results.length || results.some(({ address }) => !isPublicAddress(address))) {
    throw new DownloadError('UNSAFE_MEDIA_HOST', 'Media URL resolves to a non-public address', false);
  }
  const addresses = results
    .map(({ address, family }) => ({ address, family: family as 4 | 6 }))
    .sort((left, right) => left.family - right.family);
  return { url, addresses };
}

export async function validateRedirectUrl(location: string, base: URL) {
  return validateRemoteUrl(new URL(location, base).toString());
}

export type DownloadOptions = { mediaRoot: string; maxBytes: number; maxRedirects?: number; timeoutMs?: number };

export async function downloadImage(sourceUrl: string, options: DownloadOptions) {
  const maxRedirects = options.maxRedirects ?? 4;
  const timeoutMs = options.timeoutMs ?? 15_000;
  let current = sourceUrl;
  for (let redirect = 0; redirect <= maxRedirects; redirect += 1) {
    const { url, addresses } = await validateRemoteUrl(current);
    const dispatcher = new Agent({ connect: { lookup: createPinnedLookup(addresses) } });
    let response;
    try {
      response = await fetch(url, { dispatcher, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs), headers: { 'user-agent': 'save-for-later-media/1' } });
    } catch (error) {
      await dispatcher.close();
      throw new DownloadError('MEDIA_DOWNLOAD_UNAVAILABLE', 'Media download failed', true, safeNetworkCauseCode(error));
    }
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      await response.body?.cancel();
      await dispatcher.close();
      if (!location) throw new DownloadError('MEDIA_REDIRECT_INVALID', 'Redirect has no location', false);
      if (redirect === maxRedirects) throw new DownloadError('MEDIA_REDIRECT_LIMIT', 'Too many media redirects', false);
      current = (await validateRedirectUrl(location, url)).url.toString();
      continue;
    }
    if (!response.ok || !response.body) {
      await dispatcher.close();
      throw new DownloadError('MEDIA_HTTP_ERROR', `Media server returned ${response.status}`, response.status >= 500 || response.status === 429);
    }
    const declaredLength = Number(response.headers.get('content-length') ?? '0');
    if (declaredLength > options.maxBytes) {
      await response.body.cancel(); await dispatcher.close();
      throw new DownloadError('MEDIA_TOO_LARGE', 'Media exceeds configured size limit', false);
    }
    const chunks: Buffer[] = [];
    let size = 0;
    try {
      for await (const chunk of response.body) {
        const bytes = Buffer.from(chunk);
        size += bytes.length;
        if (size > options.maxBytes) throw new DownloadError('MEDIA_TOO_LARGE', 'Media exceeds configured size limit', false);
        chunks.push(bytes);
      }
    } finally { await dispatcher.close(); }
    const data = Buffer.concat(chunks);
    const declaredType = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
    const normalizedType = declaredType === 'image/jpg' ? 'image/jpeg' : declaredType;
    if (!normalizedType || !extensions.has(normalizedType)) {
      throw new DownloadError('INVALID_MEDIA_TYPE', 'Media is not an allowed image or its signature does not match', false);
    }
    return storeImage(data, normalizedType, options.mediaRoot);
  }
  throw new DownloadError('MEDIA_REDIRECT_LIMIT', 'Too many media redirects', false);
}

export async function storeVideo(
  chunks: AsyncIterable<Uint8Array>,
  declaredType: string | undefined,
  options: Pick<DownloadOptions, 'mediaRoot' | 'maxBytes'>,
) {
  if (declaredType && declaredType !== 'application/octet-stream' && !videoExtensions.has(declaredType)) {
    throw new DownloadError('INVALID_MEDIA_TYPE', 'Media is not an allowed video', false);
  }
  const temporary = join(options.mediaRoot, '.tmp', randomUUID());
  await mkdir(dirname(temporary), { recursive: true });
  let handle;
  let moved = false;
  try {
    handle = await open(temporary, 'wx', 0o600);
    const checksum = createHash('sha256');
    const probeChunks: Buffer[] = [];
    let probeBytes = 0;
    let size = 0;
    for await (const chunk of chunks) {
      const bytes = Buffer.from(chunk);
      size += bytes.length;
      if (size > options.maxBytes) throw new DownloadError('MEDIA_TOO_LARGE', 'Video exceeds configured size limit', false);
      checksum.update(bytes);
      if (probeBytes < 4_100) {
        const probe = bytes.subarray(0, 4_100 - probeBytes);
        probeChunks.push(probe);
        probeBytes += probe.length;
      }
      await handle.write(bytes);
    }
    await handle.close();
    handle = undefined;
    const detected = await fileTypeFromBuffer(Buffer.concat(probeChunks));
    const extension = detected && videoExtensions.get(detected.mime);
    if (!extension) throw new DownloadError('INVALID_MEDIA_TYPE', 'Video signature is not supported', false);
    const digest = checksum.digest('hex');
    const storagePath = `sha256/${digest.slice(0, 2)}/${digest}.${extension}`;
    const destination = join(options.mediaRoot, storagePath);
    await mkdir(dirname(destination), { recursive: true });
    try { await rename(temporary, destination); }
    catch (error: any) {
      if (error?.code !== 'EEXIST') throw error;
      await unlink(temporary);
    }
    moved = true;
    return { storagePath, checksum: digest, contentType: detected.mime, bytes: size };
  } finally {
    await handle?.close().catch(() => undefined);
    if (!moved) await unlink(temporary).catch(() => undefined);
  }
}

export async function downloadVideo(sourceUrl: string, options: DownloadOptions) {
  const maxRedirects = options.maxRedirects ?? 4;
  const timeoutMs = options.timeoutMs ?? 60_000;
  let current = sourceUrl;
  for (let redirect = 0; redirect <= maxRedirects; redirect += 1) {
    const { url, addresses } = await validateRemoteUrl(current);
    const dispatcher = new Agent({ connect: { lookup: createPinnedLookup(addresses) } });
    let response;
    try {
      response = await fetch(url, { dispatcher, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs), headers: { 'user-agent': 'save-for-later-media/1' } });
    } catch (error) {
      await dispatcher.close();
      throw new DownloadError('MEDIA_DOWNLOAD_UNAVAILABLE', 'Video download failed', true, safeNetworkCauseCode(error));
    }
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      await response.body?.cancel();
      await dispatcher.close();
      if (!location) throw new DownloadError('MEDIA_REDIRECT_INVALID', 'Redirect has no location', false);
      if (redirect === maxRedirects) throw new DownloadError('MEDIA_REDIRECT_LIMIT', 'Too many media redirects', false);
      current = (await validateRedirectUrl(location, url)).url.toString();
      continue;
    }
    if ([401, 403, 404, 410].includes(response.status)) {
      await response.body?.cancel();
      await dispatcher.close();
      throw new DownloadError('MEDIA_SOURCE_EXPIRED', 'The stored video link expired', false, `HTTP_${response.status}`);
    }
    if (!response.ok || !response.body) {
      await dispatcher.close();
      throw new DownloadError('MEDIA_HTTP_ERROR', `Media server returned ${response.status}`, response.status >= 500 || response.status === 429);
    }
    const declaredLength = Number(response.headers.get('content-length') ?? '0');
    if (declaredLength > options.maxBytes) {
      await response.body.cancel(); await dispatcher.close();
      throw new DownloadError('MEDIA_TOO_LARGE', 'Video exceeds configured size limit', false);
    }
    const declaredType = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
    try {
      return await storeVideo(response.body, declaredType, options);
    } finally {
      await dispatcher.close();
    }
  }
  throw new DownloadError('MEDIA_REDIRECT_LIMIT', 'Too many media redirects', false);
}
