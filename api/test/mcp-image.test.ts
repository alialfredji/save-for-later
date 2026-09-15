import assert from 'node:assert/strict';
import test from 'node:test';
import sharp from 'sharp';
import { cropFullImage } from '../src/media/crop.js';

test('cropFullImage crops to the complete image bounds', async () => {
  const input = await sharp({
    create: { width: 8, height: 5, channels: 4, background: '#336699' },
  }).png().toBuffer();

  const output = await cropFullImage(input, 'image/png');
  const metadata = await sharp(output).metadata();

  assert.equal(metadata.format, 'png');
  assert.equal(metadata.width, 8);
  assert.equal(metadata.height, 5);
});
