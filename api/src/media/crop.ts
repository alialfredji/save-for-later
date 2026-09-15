import sharp from 'sharp';

const maxInputPixels = 40_000_000;

export type CropImageType = 'image/jpeg' | 'image/png' | 'image/webp';

export async function cropFullImage(data: Buffer, mimeType: CropImageType) {
  const image = sharp(data, { failOn: 'error', limitInputPixels: maxInputPixels });
  const { width, height } = await image.metadata();
  if (!width || !height) throw new Error('Image dimensions could not be read');

  const cropped = image.extract({ left: 0, top: 0, width, height }).keepMetadata();
  if (mimeType === 'image/jpeg') return cropped.jpeg().toBuffer();
  if (mimeType === 'image/webp') return cropped.webp().toBuffer();
  return cropped.png().toBuffer();
}
