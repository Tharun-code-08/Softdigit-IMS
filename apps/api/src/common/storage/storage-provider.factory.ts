import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LocalStorageProvider } from './local-storage.provider';
import { CloudflareR2Provider } from './cloudflare-r2.provider';
import { S3Provider } from './s3.provider';
import type { StorageProvider } from './storage-provider';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';

export type StorageType = 'local' | 'r2' | 's3';

@Injectable()
export class StorageProviderFactory {
  constructor(
    private readonly config: ConfigService,
    private readonly localStorage: LocalStorageProvider,
    private readonly r2Storage: CloudflareR2Provider,
    private readonly s3Storage: S3Provider,
  ) {}

  /** Public configuration only. Changing buckets/roots must not release old allocations. */
  accountingKind(): `assets_${string}` {
    const type = this.config.get<StorageType>('STORAGE_TYPE', 'local');
    const identity = type === 'local' ? resolve(this.config.get<string>('UPLOAD_STORAGE_DIR', './storage/uploads')) : type === 's3' ? `${this.config.get('AWS_REGION', 'us-east-1')}:${this.config.get('AWS_S3_BUCKET', 'documents')}` : `${this.config.get('R2_ACCOUNT_ID', '')}:${this.config.get('R2_BUCKET_NAME', 'documents')}`;
    return `assets_${createHash('sha256').update(`${type}:${identity}`).digest('hex')}`;
  }

  getProvider(): StorageProvider {
    const storageType = this.config.get<StorageType>('STORAGE_TYPE', 'local');

    switch (storageType) {
      case 'r2':
        return this.r2Storage;
      case 's3':
        return this.s3Storage;
      case 'local':
      default:
        return this.localStorage;
    }
  }
}
