import { Injectable, ServiceUnavailableException, type OnModuleDestroy } from '@nestjs/common';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { MAX_OBJECT } from './media-processing';

@Injectable()
export class MediaStorage implements OnModuleDestroy {
  private readonly client?: S3Client;
  private readonly bucket?: string;

  constructor() {
    const { MEDIA_S3_ENDPOINT: endpoint, MEDIA_S3_BUCKET: bucket, MEDIA_S3_REGION: region,
      MEDIA_S3_ACCESS_KEY_ID: accessKeyId, MEDIA_S3_SECRET_ACCESS_KEY: secretAccessKey } = process.env;
    if (endpoint && bucket && accessKeyId && secretAccessKey) {
      this.bucket = bucket;
      this.client = new S3Client({
        endpoint, region: region || 'auto', credentials: { accessKeyId, secretAccessKey }, forcePathStyle: true,
        maxAttempts: 2, requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED',
      });
    }
  }

  get enabled() {
    return this.client !== undefined;
  }

  onModuleDestroy() {
    this.client?.destroy();
  }

  private connection(id: string) {
    if (!this.client || !this.bucket) throw new ServiceUnavailableException('Image storage is unavailable.');
    return { client: this.client, Bucket: this.bucket, Key: 'editorial/' + id + '.webp' };
  }

  async put(id: string, data: Buffer) {
    const { client, ...object } = this.connection(id);
    await client.send(new PutObjectCommand({
      ...object, Body: data, ContentType: 'image/webp', ContentLength: data.length,
    }), { abortSignal: AbortSignal.timeout(15_000) });
  }

  async get(id: string) {
    const { client, ...object } = this.connection(id);
    const body = await client.send(new GetObjectCommand({ ...object, Range: 'bytes=0-' + MAX_OBJECT }),
      { abortSignal: AbortSignal.timeout(15_000) });
    const bytes = body.Body && Buffer.from(await body.Body.transformToByteArray());
    if (!bytes?.length || bytes.length > MAX_OBJECT) throw new Error('Invalid stored image length.');
    return bytes;
  }

  async remove(id: string) {
    const { client, ...object } = this.connection(id);
    await client.send(new DeleteObjectCommand(object), { abortSignal: AbortSignal.timeout(15_000) });
  }
}
