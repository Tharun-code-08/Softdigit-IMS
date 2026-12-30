import { randomBytes } from 'node:crypto';
import { protectExport } from './export-policy';
import { TenantBackupService } from './tenant-backup.service';

const config = { getOrThrow: (key: string) => (key === 'BACKUP_ENCRYPTION_KEYS' ? JSON.stringify({ v1: Buffer.alloc(32, 1).toString('base64') }) : 'v1') };
const payload = (need: string) => ({ backupSchemaVersion: 1, company: { id: 'c1' }, crmLeads: [{ id: 'l1', need, answers: { token_amount: '500', session_time: 'morning' } }] });

describe('the backup file', () => {
  const service = new TenantBackupService({} as never, config as never);

  it('keeps every answer of a lead, whatever the field is called', () => {
    expect(protectExport(payload('chairs')).crmLeads[0].answers).toEqual({ token_amount: '500', session_time: 'morning' });
  });

  it('is not written when it could not be read back or fetched again', () => {
    expect(() => service.serializeBackup(payload('x'.repeat(2_000)) as never, { json: 1_000, file: 1_000_000 })).toThrow('too large');
    expect(() => service.serializeBackup(payload(randomBytes(2_000).toString('base64')) as never, { json: 1_000_000, file: 1_000 })).toThrow('too large');
    expect(service.serializeBackup(payload('chairs') as never).length).toBeGreaterThan(0);
  });
});
