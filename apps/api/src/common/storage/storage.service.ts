import { ForbiddenException, Injectable, Optional } from '@nestjs/common';
import type { StoragePublicUrlOptions, StorageProvider, StorageWriteOptions, StorageWriteResult } from './storage-provider';
import { StorageProviderFactory } from './storage-provider.factory';
import { TenantStorageService } from '../observability/tenant-storage.service';
import { TenantContext } from '../tenant/tenant-context';
import { LocalStorageProvider } from './local-storage.provider';

@Injectable()
export class StorageService {
  constructor(private readonly factory: StorageProviderFactory, @Optional() private readonly accounting?: TenantStorageService) {}

  private provider(): StorageProvider {
    return this.factory.getProvider();
  }

  async writeBuffer(assetKey: string, buffer: Buffer, options?: StorageWriteOptions): Promise<StorageWriteResult> {
    const provider = this.provider();
    if (!this.accounting) return provider.writeBuffer(assetKey, buffer, options);
    const companyId = options?.companyId ?? TenantContext.get()?.companyId;
    if (!companyId) throw new ForbiddenException('Tenant scope is required for asset storage');
    let result: StorageWriteResult | undefined;
    await this.accounting.store(companyId, this.factory.accountingKind(), assetKey, buffer, async () => { result = await provider.writeBuffer(assetKey, buffer, options); }, provider instanceof LocalStorageProvider ? () => provider.deleteObject(assetKey) : undefined, options?.afterPlanEnded);
    return result ?? { assetKey, bytes: buffer.length, url: provider.getPublicUrl(assetKey) };
  }

  async readBuffer(assetKey: string): Promise<Buffer> {
    return this.provider().readBuffer(assetKey);
  }

  async deleteObject(assetKey: string): Promise<void> {
    if (!this.accounting) return this.provider().deleteObject(assetKey);
    const companyId = TenantContext.get()?.companyId;
    if (!companyId) throw new ForbiddenException('Tenant scope is required for asset removal');
    return this.accounting.remove(companyId, this.factory.accountingKind(), assetKey, () => this.provider().deleteObject(assetKey));
  }

  async exists(assetKey: string): Promise<boolean> {
    return this.provider().exists(assetKey);
  }

  getPublicUrl(assetKey: string, options?: StoragePublicUrlOptions): string {
    return this.provider().getPublicUrl(assetKey, options);
  }

  async getSignedUrl(assetKey: string, expiresIn?: number): Promise<string> {
    return this.provider().getSignedUrl(assetKey, expiresIn);
  }
}
