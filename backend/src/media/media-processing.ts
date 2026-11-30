import { BadRequestException, PayloadTooLargeException, UnsupportedMediaTypeException } from '@nestjs/common';
import type { Request } from 'express';
import sharp from 'sharp';

export const MAX_UPLOAD = 10 * 1024 * 1024;
export const MAX_PIXELS = 24_000_000;
export const MAX_DIMENSION = 2048;
export const MAX_OBJECT = 2 * 1024 * 1024;

export async function readImage(request: Request): Promise<Buffer> {
  if (!request.is(['application/octet-stream', 'image/*'])) throw new UnsupportedMediaTypeException();
  const tooLarge = () => {
    request.res?.setHeader('Connection', 'close');
    request.resume();
    return new PayloadTooLargeException('Image exceeds the upload limit.');
  };
  if (Number(request.get('Content-Length')) > MAX_UPLOAD) throw tooLarge();
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    length += data.length;
    if (length > MAX_UPLOAD) throw tooLarge();
    chunks.push(data);
  }
  if (!length) throw new BadRequestException('Image is empty.');
  return Buffer.concat(chunks, length);
}

function animatedPng(data: Buffer): boolean {
  // libpng can decode the default frame of an APNG without reporting multiple pages.
  for (let offset = 8; offset + 12 <= data.length;) {
    const size = data.readUInt32BE(offset);
    const type = data.toString('ascii', offset + 4, offset + 8);
    if (type === 'acTL') return true;
    if (type === 'IEND') return false;
    offset += size + 12;
  }
  return false;
}

function imageFormat(source: Buffer) {
  if (source[0] === 0xff && source[1] === 0xd8 && source[2] === 0xff) return 'jpeg';
  if (source.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]))) return 'png';
  if (source.toString('ascii', 0, 4) === 'RIFF' && source.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}

export async function optimizeImage(source: Buffer) {
  if (source.length > MAX_UPLOAD) throw new PayloadTooLargeException();
  const expectedFormat = imageFormat(source);
  if (!expectedFormat) throw new BadRequestException('Use a static JPEG, PNG or WebP.');
  try {
    const image = sharp(source, { limitInputPixels: MAX_PIXELS, animated: true, failOn: 'warning' });
    const { format, width, height, pages } = await image.metadata();
    if (format !== expectedFormat || !width || !height ||
        width * height > MAX_PIXELS || (pages ?? 1) !== 1 || (format === 'png' && animatedPng(source))) {
      throw new BadRequestException('Use a static JPEG, PNG or WebP within the image limits.');
    }
    for (const [size, quality] of [[MAX_DIMENSION, 80], [MAX_DIMENSION, 60], [1536, 60]]) {
      const result = await image.clone().autoOrient().resize({
        width: size, height: size, fit: 'inside', withoutEnlargement: true,
      }).webp({ quality }).toBuffer({ resolveWithObject: true });
      if (result.data.length <= MAX_OBJECT) {
        return { data: result.data, width: result.info.width, height: result.info.height };
      }
    }
  } catch (error) {
    if (error instanceof BadRequestException) throw error;
    throw new BadRequestException('Image could not be decoded within the limits.');
  }
  throw new BadRequestException('Image could not be optimized within the size limit.');
}
