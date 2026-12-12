import { randomBytes } from 'node:crypto';
import { decryptBackup, encryptBackup, isEncryptedBackup } from './backup-crypto';
import { exportRecord, protectExport } from './export-policy';
import { TenantBackupService } from './tenant-backup.service';
import { BackupService } from './backup.service';
import { BackupProvider, RoleName } from '@prisma/client';
import { mkdtemp, writeFile, unlink, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { sha256Hex } from '../../common/utils/secret-crypto';

describe('tenant backup authenticated encryption', () => {
  const ring = { active: 'v2', keys: { v1: randomBytes(32).toString('base64'), v2: randomBytes(32).toString('base64') } };
  it('uses different nonces and decrypts real ciphertext without embedding the key', () => {
    const plain = Buffer.from('private customer data');
    const first = encryptBackup(plain, ring);
    const second = encryptBackup(plain, ring);
    expect(isEncryptedBackup(first)).toBe(true);
    expect(first.equals(second)).toBe(false);
    expect(first.includes(plain)).toBe(false);
    expect(first.includes(Buffer.from(ring.keys.v2, 'base64'))).toBe(false);
    expect(decryptBackup(first, ring)).toEqual(plain);
  });
  it('authenticates ciphertext, metadata and the selected key', () => {
    const encrypted = encryptBackup(Buffer.from('private'), ring);
    const tampered = Buffer.from(encrypted); tampered[tampered.length - 1] ^= 1;
    expect(() => decryptBackup(tampered, ring)).toThrow();
    const changedHeader = Buffer.from(encrypted);
    const keyIdOffset = Buffer.from('SDIMS-BACKUP-1\0').length + 1;
    changedHeader[keyIdOffset + 1] = '1'.charCodeAt(0);
    expect(() => decryptBackup(changedHeader, ring)).toThrow();
    expect(() => decryptBackup(encrypted, { ...ring, keys: { v2: randomBytes(32).toString('base64') } })).toThrow();
    expect(() => encryptBackup(Buffer.from('x'), { active: 'missing', keys: {} })).toThrow();
    const rotated = encryptBackup(Buffer.from('old backup'), { ...ring, active: 'v1' });
    expect(decryptBackup(rotated, ring).toString()).toBe('old backup');
  });
});

describe('central tenant export exclusion', () => {
  it('does not export unknown columns or credentials added later to models', () => {
    const out = exportRecord('company', { id: 'tenant', companyName: 'Retail', passwordHash: 'hash', encryptedTokens: 'ciphertext', smtpConfig: { password: 'pw' }, futureCredential: 'secret' });
    expect(out).toEqual({ id: 'tenant', companyName: 'Retail' });
    expect(() => exportRecord('backupProviderCredentials', {})).toThrow();
  });
  it('removes nested credential fields from portable custom data', () => {
    expect(exportRecord('products', { id: 'p', customFields: { grade: 'a', api_key: 'secret', nested: { refreshToken: 'refresh', note: 'safe' } } })).toEqual({ id: 'p', customFields: { grade: 'a', nested: { note: 'safe' } } });
  });
  it('does not preserve arbitrary top-level objects on secure re-import', () => {
    expect(protectExport({ company: { id: 'a' }, encryptedCredentials: { cipher: 'secret' }, apiKeys: ['secret'] })).toEqual({ company: { id: 'a' } });
  });
});

describe('unsafe recovery target protections', () => {
  it('blocks active target replacement before any deletion transaction', async () => {
    const transaction = jest.fn();
    const service = new TenantBackupService({ company: { findUniqueOrThrow: async () => ({ isActive: true }) }, accountingSettings: { findUnique: async () => null }, $transaction: transaction } as never);
    await expect(service.applyTenantReplace('tenant', {} as never, 'actor')).rejects.toThrow('isolated');
    expect(transaction).not.toHaveBeenCalled();
  });
  it('refuses replacing a company whose books are active, before anything else', async () => {
    const transaction = jest.fn();
    const service = new TenantBackupService({ company: { findUniqueOrThrow: async () => ({ isActive: false }) }, accountingSettings: { findUnique: async () => ({ status: 'ACTIVE' }) }, $transaction: transaction } as never);
    await expect(service.applyTenantReplace('tenant', {} as never, 'actor')).rejects.toThrow('keeps its books');
    expect(transaction).not.toHaveBeenCalled();
  });
  it('does not consider a different source company applicable', () => {
    const service = new TenantBackupService({} as never);
    expect(service.buildDryRunReport({ backupSchemaVersion: 1, company: { companyCode: 'A' } } as never, { companyCode: 'B' }).canApply).toBe(false);
  });
});

describe('backup authorization and input boundaries', () => {
  const actor = { id: 'u', companyId: 'a', role: RoleName.OWNER, permissions: ['security:manage'] } as never;
  function service(db: unknown, tenantBackup: unknown = {}) {
    return new BackupService(db as never, { resolveCompanyIdForUser: async () => 'a', assertFeature: async () => {}, assertFeatureWhileEnded: async () => {} } as never, tenantBackup as never, {} as never, {} as never, {} as never, { get: (_key: string, fallback: unknown) => fallback } as never, {} as never, {} as never);
  }
  it('does not expose another tenant\'s artifact', async () => {
    const findFirst = jest.fn().mockResolvedValue(null);
    await expect(service({ backupArtifact: { findFirst } }).getArtifactDownloadPath(actor, 'foreign')).rejects.toThrow('not found');
    expect(findFirst).toHaveBeenCalledWith({ where: { id: 'foreign', companyId: 'a' } });
  });
  it('refuses a foreign source upload before writing a file', async () => {
    const create = jest.fn();
    await expect(service({ backupArtifact: { create } }, { parseBackupBuffer: () => ({ company: { id: 'b' } }) }).saveUploadedArtifact(actor, { buffer: Buffer.from('data') } as never)).rejects.toThrow('does not match');
    expect(create).not.toHaveBeenCalled();
  });
  it('refuses plaintext and traversal paths before persistence', async () => {
    await expect(service({}).persistBackupArtifact({ companyId: 'a', backupJobId: 'job', provider: BackupProvider.MANUAL, fileName: '../outside', buffer: Buffer.from('unencrypted') })).rejects.toThrow('safe filenames');
  });
});

describe('artifact filesystem verification', () => {
  it('rejects a corrupted encrypted artifact before it can be downloaded', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'ims-backup-audit-'));
    const filename = join(directory, 'artifact.imsbackup');
    const ring = { active: 'v1', keys: { v1: randomBytes(32).toString('base64') } };
    const original = encryptBackup(gzipSync(Buffer.from('{}')), ring);
    const tampered = Buffer.from(original); tampered[tampered.length - 1] ^= 1;
    await writeFile(filename, tampered);
    const service = new BackupService({ backupArtifact: { findFirst: async () => ({ id: 'artifact', companyId: 'a', storagePath: filename, sha256: sha256Hex(original) }) } } as never,
      { resolveCompanyIdForUser: async () => 'a', assertFeature: async () => {}, assertFeatureWhileEnded: async () => {} } as never,
      {} as never, {} as never, {} as never, {} as never,
      { get: (key: string, fallback: unknown) => key === 'BACKUP_STORAGE_DIR' ? directory : fallback } as never,
      {} as never, {} as never);
    try {
      await expect(service.getArtifactDownloadPath({ id: 'u', role: RoleName.OWNER, permissions: ['security:manage'] } as never, 'artifact')).rejects.toThrow('checksum');
    } finally { await unlink(filename); await rmdir(directory); }
  });
});
