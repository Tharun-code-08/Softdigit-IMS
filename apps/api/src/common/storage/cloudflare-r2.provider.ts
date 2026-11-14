import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { createHash } from 'node:crypto';
import type { StorageProvider, StoragePublicUrlOptions, StorageWriteResult, StorageWriteOptions } from './storage-provider';

@Injectable()
export class CloudflareR2Provider implements StorageProvider {
  private readonly logger = new Logger(CloudflareR2Provider.name);
  private s3Client?: S3Client;
  private readonly bucket: string;
  private readonly accountId?: string;

  constructor(private readonly config: ConfigService) {
    this.bucket = this.config.get<string>('R2_BUCKET_NAME', 'documents');
    this.accountId = this.config.get<string>('R2_ACCOUNT_ID');
  }

  private getClient(): S3Client {
    if (this.s3Client) {
      return this.s3Client;
    }

    const accountId = this.config.get<string>('R2_ACCOUNT_ID');
    const accessKeyId = this.config.get<string>('R2_ACCESS_KEY_ID');
    const secretAccessKey = this.config.get<string>('R2_SECRET_ACCESS_KEY');

    if (!accountId || !accessKeyId || !secretAccessKey) {
      throw new Error('Missing Cloudflare R2 credentials: R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY');
    }

    this.s3Client = new S3Client({
      region: 'auto',
      endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId,
        secretAccessKey,
      },
    });

    return this.s3Client;
  }

  async listObjects(cursor?: string, limit = 10) {
    const page = await this.getClient().send(new ListObjectsV2Command({ Bucket: this.bucket, ContinuationToken: cursor, MaxKeys: Math.min(1000, Math.max(1, limit)) }));
    return { keys: (page.Contents ?? []).flatMap((row) => row.Key && !row.Key.endsWith('/') ? [row.Key] : []), nextCursor: page.IsTruncated ? page.NextContinuationToken : undefined };
  }

  async writeBuffer(
    assetKey: string,
    buffer: Buffer,
    options?: StorageWriteOptions,
  ): Promise<StorageWriteResult> {
    try {
      await this.getClient().send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: assetKey,
          Body: buffer,
          ContentType: options?.contentType || 'application/octet-stream',
          CacheControl: options?.cacheControl,
        }),
      );

      const url = await this.getSignedUrl(assetKey, 3600); // 1 hour
      return { assetKey, bytes: buffer.length, url };
    } catch (error) {
      this.logger.error(`Failed to write to R2: ${error.message}`, error);
      throw error;
    }
  }

async inspectObject(assetKey: string): Promise<{ bytes: number; checksum: string } | null> {
    try {
      const response = await this.getClient().send(new GetObjectCommand({ Bucket: this.bucket, Key: assetKey }));
      if (!response.Body) throw new Error('Storage inspection returned no body');
      const digest = createHash('sha256'); let bytes = 0;
      for await (const part of response.Body as AsyncIterable<Uint8Array>) { bytes += part.byteLength; digest.update(part); }
      return { bytes, checksum: digest.digest('hex') };
    } catch (error) {
      const failure = error as { name?: string; $metadata?: { httpStatusCode?: number } };
      if (failure.name === 'NoSuchKey' || failure.$metadata?.httpStatusCode === 404) return null;
      throw error;
    }
  }

  async readBuffer(assetKey: string): Promise<Buffer> {
    try {
      const response = await this.getClient().send(
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: assetKey,
        }),
      );
      return Buffer.from(await response.Body?.transformToByteArray() || []);
    } catch (error) {
      this.logger.error(`Failed to read from R2: ${error.message}`, error);
      throw error;
    }
  }

  async deleteObject(assetKey: string): Promise<void> {
    try {
      await this.getClient().send(
        new DeleteObjectCommand({
          Bucket: this.bucket,
          Key: assetKey,
        }),
      );
    } catch (error) {
      this.logger.error(`Failed to delete from R2: ${error.message}`, error);
      throw error;
    }
  }

  async exists(assetKey: string): Promise<boolean> {
    try {
      await this.getClient().send(
        new HeadObjectCommand({
          Bucket: this.bucket,
          Key: assetKey,
        }),
      );
      return true;
    } catch (error: any) {
      if (error.name === 'NotFound' || error.$metadata?.httpStatusCode === 404) {
        return false;
      }
      this.logger.error(`Failed to check existence in R2: ${error.message}`, error);
      throw error;
    }
  }

  getPublicUrl(assetKey: string, options?: StoragePublicUrlOptions): string {
    const publicDomain = this.config.get<string>(
      'R2_PUBLIC_DOMAIN',
      `https://${this.bucket}.${this.accountId}.r2.cloudflarestorage.com`,
    );
    const url = `${publicDomain}/${assetKey}`;
    if (options?.version) {
      return `${url}?v=${options.version}`;
    }
    return url;
  }

  async getSignedUrl(assetKey: string, expiresIn: number = 3600): Promise<string> {
    try {
      const command = new GetObjectCommand({
        Bucket: this.bucket,
        Key: assetKey,
      });
      return await getSignedUrl(this.getClient(), command, { expiresIn });
    } catch (error) {
      this.logger.error(`Failed to generate signed URL: ${error.message}`, error);
      throw error;
    }
  }
}
