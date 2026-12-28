import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { AttachmentStorage } from '../storage/attachment-storage';
import { StorageInventoryService } from './storage-inventory.service';

const COMPANY = '11111111-1111-1111-1111-111111111111';

describe('StorageInventoryService', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'inventory-'));
  });
  afterEach(() => fs.rm(dir, { recursive: true, force: true }));

  it('accounts for attachment files, read from their own store', async () => {
    const values: Record<string, string> = {
      UPLOAD_STORAGE_DIR: path.join(dir, 'uploads'),
      EXPORT_STORAGE_DIR: path.join(dir, 'exports'),
      BACKUP_STORAGE_DIR: path.join(dir, 'backups'),
      ATTACHMENTS_DIR: path.join(dir, 'attachments'),
    };
    const config = { get: (key: string, fallback?: string) => values[key] ?? fallback } as unknown as ConfigService;
    const attachments = new AttachmentStorage(config);
    const key = `tenant-${COMPANY}/attachments/a/b`;
    await attachments.put(key, Buffer.from('hello'), 'text/plain');
    const prisma = {
      company: { findUnique: jest.fn().mockResolvedValue({ id: COMPANY }) },
      tenantStorageObject: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const accounting = { adoptVerified: jest.fn().mockResolvedValue(undefined) };
    const factory = { accountingKind: () => 'assets_main' };
    const modules = { get: (token: unknown) => (token === AttachmentStorage ? attachments : factory) };
    const service = new StorageInventoryService(prisma as never, accounting as never, config, modules as never);

    await service.scanBatch().catch(() => undefined);

    expect(accounting.adoptVerified).toHaveBeenCalledWith(COMPANY, attachments.kind(), key, {
      bytes: 5,
      checksum: createHash('sha256').update('hello').digest('hex'),
    });
  });
});
