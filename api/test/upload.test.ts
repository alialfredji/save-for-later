import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import Fastify from 'fastify';
import multipart from '@fastify/multipart';
import { fileRoutes } from '../src/routes/files.js';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lXcAAAAASUVORK5CYII=', 'base64');

function uploadBody(data: Buffer, contentType: string) {
  return Buffer.concat([
    Buffer.from(`--image\r\nContent-Disposition: form-data; name="file"; filename="photo.png"\r\nContent-Type: ${contentType}\r\n\r\n`),
    data,
    Buffer.from('\r\n--image--\r\n'),
  ]);
}

test('uploaded images use the existing private file storage', async () => {
  const root = await mkdtemp(join(tmpdir(), 'note-image-'));
  const app = Fastify();
  try {
    await app.register(multipart);
    await fileRoutes(app, root, 1024);
    const response = await app.inject({
      method: 'POST', url: '/files',
      headers: { 'content-type': 'multipart/form-data; boundary=image' },
      payload: uploadBody(png, 'image/png'),
    });
    assert.equal(response.statusCode, 201);
    const { storagePath } = response.json().image;
    assert.deepEqual(await readFile(join(root, storagePath)), png);
    const fetched = await app.inject({ method: 'GET', url: `/files/${storagePath}` });
    assert.equal(fetched.statusCode, 200);
    assert.deepEqual(fetched.rawPayload, png);
    await mkdir(join(root, 'sha256', 'aa'), { recursive: true });
    await writeFile(join(root, 'sha256', 'aa', 'video.mp4'), 'video');
    const video = await app.inject({ method: 'GET', url: '/files/sha256/aa/video.mp4' });
    assert.equal(video.statusCode, 200);
    assert.equal(video.headers['content-type'], 'video/mp4');
  } finally {
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('upload rejects image MIME types that do not match the file', async () => {
  const root = await mkdtemp(join(tmpdir(), 'note-image-'));
  const app = Fastify();
  try {
    await app.register(multipart);
    await fileRoutes(app, root, 1024);
    const response = await app.inject({
      method: 'POST', url: '/files',
      headers: { 'content-type': 'multipart/form-data; boundary=image' },
      payload: uploadBody(png, 'image/jpeg'),
    });
    assert.equal(response.statusCode, 400);
  } finally {
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});
