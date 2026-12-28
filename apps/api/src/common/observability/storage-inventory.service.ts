import { Injectable, Logger } from '@nestjs/common';
import { lastUsedCompanyId } from '../auth/company-members';
import { ConfigService } from '@nestjs/config';
import { ModuleRef } from '@nestjs/core';
import * as fs from 'node:fs/promises';
import type { Dir } from 'node:fs';
import * as path from 'node:path';
import { PrismaService } from '../../prisma/prisma.service';
import { TenantContext } from '../tenant/tenant-context';
import { StorageProviderFactory } from '../storage/storage-provider.factory';
import { LocalStorageProvider } from '../storage/local-storage.provider';
import { AttachmentStorage } from '../storage/attachment-storage';
import { TenantStorageService, type StorageKind } from './tenant-storage.service';

type Candidate = { key: string; kind: StorageKind; root: string; unsafe?: boolean; remote?: boolean };
/** Constant-memory local inventory. A restart starts the scan again; adoption is
 * idempotent. Unknown ownership blocks legacy baselines instead of assigning
 * another tenant's bytes or inventing complete coverage. */
@Injectable()
export class StorageInventoryService {
  private readonly logger = new Logger(StorageInventoryService.name);
  private scan?: AsyncGenerator<Candidate>;
  private unknown = 0; private checked = 0; private remote = false; private identity = '';
  constructor(private readonly prisma: PrismaService, private readonly accounting: TenantStorageService, private readonly config: ConfigService, private readonly modules: ModuleRef) {}
  private async *walk(root: string, kind: StorageKind, relative = ''): AsyncGenerator<Candidate> {
    let directory: Dir;
    try { directory = await fs.opendir(path.join(root, relative)); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT' && !relative) return; throw error; }
    for await (const entry of directory) {
      const key = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) yield { root, kind, key, unsafe: true };
      else if (entry.isDirectory()) yield* this.walk(root, kind, key);
      else if (entry.isFile()) yield { root, kind, key };
    }
  }
  private roots() {
    const uploads = path.resolve(this.config.get<string>('UPLOAD_STORAGE_DIR', './storage/uploads'));
    const exports = path.resolve(this.config.get<string>('EXPORT_STORAGE_DIR', './storage/exports'));
    const backups = path.resolve(this.config.get<string>('BACKUP_STORAGE_DIR', './storage/backups'));
    const factory = this.modules.get(StorageProviderFactory, { strict: false });
    const local = this.config.get<string>('STORAGE_TYPE', 'local') === 'local';
    return { uploads, exports, backups, local, assets: factory.accountingKind(), attachments: this.attachments().kind() };
  }
  private attachments() { return this.modules.get(AttachmentStorage, { strict: false }); }
  private async *inventory(roots: ReturnType<StorageInventoryService['roots']>) {
    yield* this.walk(roots.uploads, TenantStorageService.localKind('uploads', roots.uploads));
    if (roots.exports !== roots.uploads) yield* this.walk(roots.exports, TenantStorageService.localKind('exports', roots.exports));
    if (roots.backups !== roots.uploads && roots.backups !== roots.exports) yield* this.walk(roots.backups, TenantStorageService.localKind('backups', roots.backups));
    if (!roots.local) {
      const provider = this.modules.get(StorageProviderFactory, { strict: false }).getProvider();
      if (!provider.listObjects) throw new Error('Remote storage inventory is unsupported');
      let cursor: string | undefined;
      do {
        const page = await provider.listObjects(cursor, 10);
        for (const key of page.keys) yield { key, kind: roots.assets, root: 'remote', remote: true };
        cursor = page.nextCursor;
      } while (cursor);
      this.remote = false;
    }
    let page: string | undefined;
    do {
      const listed = await this.attachments().list(page);
      for (const key of listed.keys) yield { key, kind: roots.attachments, root: 'attachments' };
      page = listed.nextCursor;
    } while (page);
  }
  private async owner(key: string) {
    const [kind, owner] = key.split('/'); const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
    if (kind.startsWith('tenant-') && uuid.test(kind.slice(7))) return (await this.prisma.company.findUnique({ where: { id: kind.slice(7) }, select: { id: true } }))?.id;
    if (kind === 'company-logo' && uuid.test(owner ?? '')) return (await this.prisma.company.findUnique({ where: { id: owner }, select: { id: true } }))?.id;
    if (kind === 'shop-logo' && uuid.test(owner ?? '')) return (await this.prisma.shop.findUnique({ where: { id: owner }, select: { companyId: true } }))?.companyId;
    if (kind === 'returns' && uuid.test(owner ?? '')) return (await this.prisma.supplierReturn.findUnique({ where: { id: owner }, select: { shop: { select: { companyId: true } } } }))?.shop.companyId;
    const id = owner?.slice(0, 36); if (!uuid.test(id ?? '')) return undefined;
    if (kind === 'products') return (await this.prisma.product.findUnique({ where: { id }, select: { companyId: true } }))?.companyId;
    // An avatar belongs to a person, not a company: attributed to the one they last worked in.
    if (kind === 'avatars') return (await lastUsedCompanyId(this.prisma, id)) ?? undefined;
    return undefined;
  }
  async scanBatch() {
    const roots = this.roots(); const identity = JSON.stringify(roots);
    if (identity !== this.identity) { await this.scan?.return(undefined); this.scan = undefined; this.identity = identity; }
    if (!this.scan) { this.unknown = 0; this.checked = 0; this.remote = !roots.local; this.scan = this.inventory(roots); }
    for (let count = 0; count < 10; count++) {
      const candidate = await this.scan.next();
      if (candidate.done) {
        // Apply a bounded set of pending legacy baselines per pass. Completed
        // new-tenant baselines are not downgraded by unrelated orphaned files.
        let pending = await this.prisma.company.findMany({ where: { companySettings: { none: { key: 'storage-ledger-backfill-v1' } } }, select: { id: true }, take: 100, orderBy: { id: 'asc' } });
        if (!pending.length) pending = await this.prisma.company.findMany({ where: { companySettings: { some: { key: 'storage-ledger-backfill-v1', value: { contains: '"state":"BLOCKED"' } } } }, select: { id: true }, take: 100, orderBy: { id: 'asc' } });
        const state = this.unknown || this.remote ? 'BLOCKED' : 'COMPLETE';
        for (const company of pending) {
          const value = JSON.stringify({ state, origin: 'VERIFIED_INVENTORY', checked: this.checked, unattributed: this.unknown, remoteInventoryRequired: this.remote, scannedAt: new Date().toISOString(), identity });
          await this.prisma.companySetting.upsert({ where: { companyId_key: { companyId: company.id, key: 'storage-ledger-backfill-v1' } }, create: { companyId: company.id, key: 'storage-ledger-backfill-v1', value }, update: { value } });
        }
        this.scan = undefined;
        return { done: true, checked: this.checked, unattributed: this.unknown, remoteInventoryRequired: this.remote, state };
      }
      const file = candidate.value; this.checked++;
      try {
        let companyId = file.unsafe ? undefined : await this.owner(file.key);
        // Old backup filenames have shortened tenant IDs; only their persisted
        // artifact record can prove ownership. Never infer it from that prefix.
        if (!file.unsafe && !companyId && file.root === roots.backups) companyId = (await this.prisma.backupArtifact.findFirst({ where: { storagePath: { in: [path.join(file.root, file.key), path.join(this.config.get<string>('BACKUP_STORAGE_DIR', './storage/backups'), file.key)] } }, select: { companyId: true } }))?.companyId;
        if (!companyId) { this.unknown++; continue; }
        let kind = file.kind;
        if (roots.local && file.root === roots.uploads && ['company-logo', 'shop-logo'].includes(file.key.split('/')[0])) kind = roots.assets;
        await TenantContext.run({ companyId, systemAccess: false, inRLSTx: false }, async () => {
          // Existing tracked keys can use another category on the same local root.
          // Preserve that backing identity instead of allocating the same file twice.
          const validKinds = file.root === roots.uploads && roots.local ? [kind, roots.assets, TenantStorageService.localKind('uploads', roots.uploads)] : [kind];
          if (await this.prisma.tenantStorageObject.findFirst({ where: { companyId, objectKey: file.key, storageKind: { in: validKinds } }, select: { id: true } })) return;
          let actual: { bytes: number; checksum: string } | null;
          if (file.root === 'attachments') actual = await this.attachments().inspect(file.key);
          else {
            const provider = file.remote ? this.modules.get(StorageProviderFactory, { strict: false }).getProvider() : new LocalStorageProvider(new ConfigService({ UPLOAD_STORAGE_DIR: file.root }));
            if (!provider.inspectObject) throw new Error('Storage integrity inspection unavailable');
            actual = await provider.inspectObject(file.key);
          }
          if (actual) await this.accounting.adoptVerified(companyId, kind, file.key, actual);
        });
      } catch { this.unknown++; this.logger.warn('Historical storage inspection failed; baseline remains incomplete'); }
    }
    return { done: false, checked: this.checked, unattributed: this.unknown, remoteInventoryRequired: this.remote };
  }
}
