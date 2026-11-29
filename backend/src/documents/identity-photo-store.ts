import { BadRequestException, Injectable, PayloadTooLargeException, ServiceUnavailableException } from '@nestjs/common';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { lstat, readdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import sharp from 'sharp';
import { uuid } from '../identity/identity-input';

export const maxPhotoBytes = 5 * 1024 * 1024;
export const maxPhotoPixels = 16_000_000;
export const photoLifetime = 24 * 60 * 60_000;
const jpeg = Buffer.from([0xff, 0xd8, 0xff]);
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export async function sanitizePhoto(bytes: Buffer, mediaType: string) {
  if (bytes.length > maxPhotoBytes) throw new PayloadTooLargeException();
  const magic = mediaType === 'image/jpeg' ? jpeg : mediaType === 'image/png' ? png : null;
  if (!magic || !bytes.subarray(0, magic.length).equals(magic)) throw new BadRequestException('Invalid photo format.');
  try {
    const image = sharp(bytes, { limitInputPixels: maxPhotoPixels, failOn: 'warning' });
    const info = await image.metadata();
    if ((info.pages ?? 1) !== 1 || (mediaType === 'image/jpeg' ? info.format !== 'jpeg' : info.format !== 'png')) {
      throw new Error('Unrecognized photo.');
    }
    const output = image.rotate();
    const result = await (mediaType === 'image/jpeg' ? output.jpeg() : output.png()).toBuffer();
    if (result.length > maxPhotoBytes) throw new PayloadTooLargeException();
    return result;
  } catch (error) {
    if (error instanceof PayloadTooLargeException) throw error;
    throw new BadRequestException('Invalid or oversized photo.');
  }
}

function absent(error: unknown) {
  return (error as NodeJS.ErrnoException).code === 'ENOENT';
}

@Injectable()
export class IdentityPhotoStore {
  readonly enabled = process.env.DOCUMENTS_DEMO === 'true';
  private readonly directory = process.env.DOCUMENTS_PHOTO_DIR;
  private readonly key: Buffer | undefined;

  constructor() {
    if (!this.enabled) return;
    const key = process.env.DOCUMENTS_PHOTO_KEY;
    if (!this.directory || !isAbsolute(this.directory) || !key || !/^[a-f0-9]{64}$/i.test(key)) {
      throw new Error('Documents demo requires private photo storage and a separate 32-byte key.');
    }
    this.key = Buffer.from(key, 'hex');
  }

  requireEnabled() {
    if (!this.enabled) throw new ServiceUnavailableException('Documents demo is disabled.');
  }

  private async privateDirectory() {
    this.requireEnabled();
    const info = await lstat(this.directory!);
    if (!info.isDirectory() || (info.mode & 0o077) !== 0) throw new Error('Photo storage is not private.');
    return this.directory!;
  }

  async write(id: string, bytes: Buffer) {
    const directory = await this.privateDirectory();
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key!, iv);
    cipher.setAAD(Buffer.from(id));
    const encrypted = Buffer.concat([cipher.update(bytes), cipher.final()]);
    await writeFile(join(directory, id), Buffer.concat([iv, cipher.getAuthTag(), encrypted]), { flag: 'wx', mode: 0o600 });
  }

  async read(id: string) {
    try {
      const bytes = await readFile(join(await this.privateDirectory(), id));
      const decipher = createDecipheriv('aes-256-gcm', this.key!, bytes.subarray(0, 12));
      decipher.setAAD(Buffer.from(id));
      decipher.setAuthTag(bytes.subarray(12, 28));
      return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]);
    } catch (error) {
      if (absent(error)) return null;
      throw error;
    }
  }

  async remove(id: string) {
    const directory = await this.privateDirectory();
    try {
      await unlink(join(directory, id));
    } catch (error) {
      if (!absent(error)) throw error;
    }
  }

  async expiredObjects(before: Date) {
    const directory = await this.privateDirectory();
    const files = await readdir(directory, { withFileTypes: true });
    const expired: string[] = [];
    for (const entry of files) {
      if (!entry.isFile() || !uuid(entry.name)) continue;
      try {
        if ((await lstat(join(directory, entry.name))).mtime < before) expired.push(entry.name);
      } catch (error) {
        if (!absent(error)) throw error;
      }
    }
    return expired;
  }
}
