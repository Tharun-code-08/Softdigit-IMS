import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs/promises';
import type { Dirent } from 'node:fs';
import * as path from 'node:path';

type Page = { keys: string[]; nextCursor?: string };

/**
 * Where the files attached to comments are kept: a local folder, or a private S3 bucket of their own. Separate from
 * the other uploads, which are served to anyone who has the link.
 */
@Injectable()
export class AttachmentStorage {
  private client?: S3Client;

  constructor(private readonly config: ConfigService) {}

  private s3(): boolean {
    return this.config.get<string>('ATTACHMENTS_STORAGE') === 's3';
  }

  private dir(): string {
    return path.resolve(this.config.get<string>('ATTACHMENTS_DIR') ?? './storage/attachments');
  }

  private bucket(): string {
    return this.config.get<string>('ATTACHMENTS_S3_BUCKET') ?? '';
  }

  private region(): string {
    return this.config.get<string>('ATTACHMENTS_S3_REGION') ?? this.config.get<string>('AWS_REGION') ?? 'ap-south-1';
  }

  /** Region only, so the server's own AWS role is used: no access keys. */
  private s3Client(): S3Client {
    return (this.client ??= new S3Client({ region: this.region() }));
  }

  /** The storage accounting's name for this backing. */
  kind(): `assets_${string}` {
    const identity = this.s3() ? `attachments:s3:${this.region()}:${this.bucket()}` : `attachments:local:${this.dir()}`;
    return `assets_${createHash('sha256').update(identity).digest('hex')}`;
  }

  /** False in production until someone chooses a backend, so that files never pile up on the server by accident. */
  configured(): boolean {
    return this.config.get<string>('NODE_ENV') !== 'production' || !!this.config.get<string>('ATTACHMENTS_STORAGE');
  }

  private file(key: string): string {
    if (!key || key.includes('\\') || path.posix.isAbsolute(key) || key.split('/').some((part) => !part || part === '.' || part === '..'))
      throw new Error('Invalid attachment key');
    return path.join(this.dir(), key);
  }

  async put(storageKey: string, content: Buffer, contentType: string): Promise<void> {
    const target = this.file(storageKey);
    if (this.s3()) {
      await this.s3Client().send(new PutObjectCommand({ Bucket: this.bucket(), Key: storageKey, Body: content, ContentType: contentType }));
      return;
    }
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, content, { mode: 0o600 });
  }

  async read(storageKey: string): Promise<Buffer> {
    const target = this.file(storageKey);
    if (!this.s3()) return fs.readFile(target);
    const response = await this.s3Client().send(new GetObjectCommand({ Bucket: this.bucket(), Key: storageKey }));
    if (!response.Body) throw new Error('Attachment storage returned no body');
    return Buffer.from(await response.Body.transformToByteArray());
  }

  /** A missing object is not an error. */
  async remove(storageKey: string): Promise<void> {
    const target = this.file(storageKey);
    if (this.s3()) {
      await this.s3Client().send(new DeleteObjectCommand({ Bucket: this.bucket(), Key: storageKey }));
      return;
    }
    await fs.rm(target, { force: true });
  }

  async inspect(storageKey: string): Promise<{ bytes: number; checksum: string } | null> {
    let content: Buffer;
    try {
      content = await this.read(storageKey);
    } catch (error) {
      const failure = error as { code?: string; name?: string; $metadata?: { httpStatusCode?: number } };
      if (failure.code === 'ENOENT' || failure.name === 'NoSuchKey' || failure.$metadata?.httpStatusCode === 404) return null;
      throw error;
    }
    return { bytes: content.length, checksum: createHash('sha256').update(content).digest('hex') };
  }

  async list(cursor?: string, limit = 500): Promise<Page> {
    if (this.s3()) {
      const page = await this.s3Client().send(
        new ListObjectsV2Command({ Bucket: this.bucket(), ContinuationToken: cursor, MaxKeys: Math.min(1000, Math.max(1, limit)) }),
      );
      return {
        keys: (page.Contents ?? []).flatMap((row) => (row.Key && !row.Key.endsWith('/') ? [row.Key] : [])),
        nextCursor: page.IsTruncated ? page.NextContinuationToken : undefined,
      };
    }
    let entries: Dirent[];
    try {
      entries = await fs.readdir(this.dir(), { recursive: true, withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { keys: [], nextCursor: undefined };
      throw error;
    }
    const all = entries
      .filter((entry) => entry.isFile())
      .map((entry) => path.relative(this.dir(), path.join(entry.parentPath, entry.name)).split(path.sep).join('/'))
      .sort();
    const rest = cursor ? all.filter((key) => key > cursor) : all;
    const keys = rest.slice(0, limit);
    return { keys, nextCursor: rest.length > keys.length ? keys[keys.length - 1] : undefined };
  }
}
