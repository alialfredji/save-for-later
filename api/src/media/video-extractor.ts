import { spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { DownloadError, storeVideo, validateRemoteUrl, type DownloadOptions } from './download.js';

export const extractableVideoPlatforms = new Set([
  'youtube', 'instagram', 'tiktok', 'linkedin', 'threads', 'twitter',
]);

const platformHosts: Record<string, string[]> = {
  youtube: ['youtube.com', 'youtu.be', 'youtube-nocookie.com'],
  instagram: ['instagram.com', 'instagr.am'],
  tiktok: ['tiktok.com'],
  linkedin: ['linkedin.com', 'lnkd.in'],
  threads: ['threads.com', 'threads.net'],
  twitter: ['x.com', 'twitter.com', 't.co', 'fxtwitter.com', 'fixupx.com'],
};

type ExtractorRunner = (command: string, args: string[], timeoutMs: number) => Promise<string>;
export type VideoExtractorOptions = Pick<DownloadOptions, 'mediaRoot' | 'maxBytes'> & {
  platform: string;
  position?: number;
  command?: string;
  timeoutMs?: number;
  run?: ExtractorRunner;
};

function matchesPlatformHost(platform: string, hostname: string) {
  return (platformHosts[platform] ?? []).some(
    allowed => hostname === allowed || hostname.endsWith(`.${allowed}`),
  );
}

async function runExtractor(command: string, args: string[], timeoutMs: number) {
  return await new Promise<string>((resolveOutput, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      if (output.length < 32_768) output += chunk.slice(0, 32_768 - output.length);
    });
    child.stderr.resume();
    child.on('error', error => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', code => {
      clearTimeout(timer);
      if (timedOut) return reject(new Error('extractor_timeout'));
      if (code !== 0) return reject(new Error(`extractor_exit_${code ?? 'unknown'}`));
      const filepath = output.trim().split(/\r?\n/).filter(Boolean).at(-1);
      return filepath ? resolveOutput(filepath) : reject(new Error('extractor_no_output'));
    });
  });
}

export async function extractPlatformVideo(pageUrl: string, options: VideoExtractorOptions) {
  if (!extractableVideoPlatforms.has(options.platform)) {
    throw new DownloadError('VIDEO_PLATFORM_UNSUPPORTED', 'Video downloads are not supported for this platform', false);
  }
  let parsed: URL;
  try { parsed = new URL(pageUrl); }
  catch { throw new DownloadError('VIDEO_PLATFORM_URL_INVALID', 'Saved URL does not match its social platform', false); }
  if (!matchesPlatformHost(options.platform, parsed.hostname.toLowerCase())) {
    throw new DownloadError('VIDEO_PLATFORM_URL_INVALID', 'Saved URL does not match its social platform', false);
  }
  const { url } = await validateRemoteUrl(parsed.toString());
  const temporaryRoot = join(options.mediaRoot, '.tmp');
  await mkdir(temporaryRoot, { recursive: true });
  const temporaryDirectory = await mkdtemp(join(temporaryRoot, 'extract-'));
  const outputTemplate = join(temporaryDirectory, 'video.%(ext)s');
  const args = [
    '--ignore-config', '--quiet', '--no-warnings', '--no-progress',
    '--max-filesize', String(options.maxBytes), '--js-runtimes', 'node',
    '--format', 'bestvideo*+bestaudio/best',
    '--merge-output-format', 'mp4', '--remux-video', 'mp4',
    '--output', outputTemplate, '--print', 'after_move:filepath',
  ];
  if (options.platform === 'youtube') args.push('--no-playlist');
  else args.push('--playlist-items', String((options.position ?? 0) + 1));
  args.push('--', url.toString());
  try {
    const filepath = resolve(await (options.run ?? runExtractor)(options.command ?? 'yt-dlp', args, options.timeoutMs ?? 5 * 60_000));
    const allowedRoot = `${resolve(temporaryDirectory)}${sep}`;
    if (!filepath.startsWith(allowedRoot)) {
      throw new DownloadError('MEDIA_EXTRACTOR_OUTPUT_INVALID', 'Video extractor returned an invalid file path', false);
    }
    return await storeVideo(createReadStream(filepath), undefined, options);
  } catch (error) {
    if (error instanceof DownloadError) throw error;
    const cause = error instanceof Error && /^extractor_(?:timeout|exit_\d+|no_output)$/.test(error.message)
      ? error.message.toUpperCase()
      : undefined;
    throw new DownloadError('MEDIA_EXTRACTOR_FAILED', 'The social platform video could not be extracted', true, cause);
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
}
