import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { basename, extname, relative, resolve, sep } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { ApiError } from '../errors.js';
import { DownloadError, storeImage } from '../media/download.js';

const contentTypes: Record<string, string> = {
  '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.avif': 'image/avif',
  '.mp4': 'video/mp4', '.m4v': 'video/x-m4v', '.mov': 'video/quicktime', '.webm': 'video/webm',
};

export async function fileRoutes(app: FastifyInstance, mediaRoot: string, maxImageBytes: number) {
  const root = await realpath(resolve(mediaRoot));
  app.post('/files', async (request, reply) => {
    const part = await request.file({ limits: { files: 1, fileSize: maxImageBytes } });
    if (!part || !part.mimetype.startsWith('image/')) {
      throw new ApiError(400, 'INVALID_IMAGE_UPLOAD', 'Choose an image to upload');
    }
    const data = await part.toBuffer();
    if (!data.length || part.file.truncated) {
      throw new ApiError(400, 'INVALID_IMAGE_UPLOAD', 'Image is empty or too large');
    }
    try {
      const image = await storeImage(data, part.mimetype, root);
      return reply.code(201).send({ image });
    } catch (error) {
      if (error instanceof DownloadError) {
        throw new ApiError(400, error.code, error.message);
      }
      throw error;
    }
  });
  app.get('/files/*', async (request, reply) => {
    const rawPath = (request.params as { '*': string })['*'];
    let decoded: string;
    try { decoded = decodeURIComponent(rawPath); } catch { throw new ApiError(400, 'INVALID_FILE_PATH', 'File path is invalid'); }
    if (!decoded || decoded.includes('\0') || decoded.includes('\\')) throw new ApiError(400, 'INVALID_FILE_PATH', 'File path is invalid');
    const candidate = resolve(root, decoded);
    const lexical = relative(root, candidate);
    if (!lexical || lexical === '..' || lexical.startsWith(`..${sep}`)) throw new ApiError(400, 'INVALID_FILE_PATH', 'File path is invalid');
    let actual: string;
    try { actual = await realpath(candidate); } catch { throw new ApiError(404, 'FILE_NOT_FOUND', 'File not found'); }
    const physical = relative(root, actual);
    if (!physical || physical === '..' || physical.startsWith(`..${sep}`)) throw new ApiError(400, 'INVALID_FILE_PATH', 'File path is invalid');
    const info = await stat(actual);
    if (!info.isFile()) throw new ApiError(404, 'FILE_NOT_FOUND', 'File not found');
    const checksum = basename(actual).split('.', 1)[0];
    return reply
      .header('content-type', contentTypes[extname(actual).toLowerCase()] ?? 'application/octet-stream')
      .header('content-length', info.size)
      .header('content-disposition', 'inline')
      .header('etag', `"sha256-${checksum}"`)
      .header('cache-control', 'private, max-age=31536000, immutable')
      .send(createReadStream(actual));
  });
}
