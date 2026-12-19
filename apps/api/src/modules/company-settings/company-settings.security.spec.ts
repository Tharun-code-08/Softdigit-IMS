import { CompanySettingsService } from './company-settings.service';
describe('reserved tenant metering settings', () => {
  const user = { companyId: '11111111-1111-4111-8111-111111111111' } as never;
  it.each(['tenant-quota-overrides-v1', 'tenant-operational-alerts-v1', 'tenant-rate-limit-v1', 'storage-ledger-backfill-v1'])('refuses generic read/write of %s before any database mutation', async (key) => {
    const upsert = jest.fn(); const read = jest.fn();
    const service = new CompanySettingsService({ companySetting: { upsert, findUnique: read } } as never);
    await expect(service.upsert(user, key, '{}')).rejects.toMatchObject({ status: 403 });
    await expect(service.get(user, key)).rejects.toMatchObject({ status: 403 });
    expect(upsert).not.toHaveBeenCalled(); expect(read).not.toHaveBeenCalled();
  });
  it('keeps ordinary settings editable and excludes internal namespaces from lists', async () => {
    const upsert = jest.fn(); const findMany = jest.fn(); const service = new CompanySettingsService({ companySetting: { upsert, findMany } } as never);
    await service.upsert(user, 'UNKNOWN_BARCODE_POLICY', 'ASK');
    expect(upsert).toHaveBeenCalled(); await service.list(user);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ companyId: '11111111-1111-4111-8111-111111111111', AND: expect.arrayContaining([{ NOT: { key: { startsWith: 'tenant-quota-' } } }]) }) }));
  });
});

describe('the business template', () => {
  const user = { companyId: '11111111-1111-4111-8111-111111111111' } as never;
  it('is readable by the workspace (the app shows its screens from it) but cannot be written by it', async () => {
    const upsert = jest.fn();
    const findUnique = jest.fn().mockResolvedValue({ key: 'business.template', value: 'guest-house' });
    const service = new CompanySettingsService({ companySetting: { upsert, findUnique } } as never);
    await expect(service.get(user, 'business.template')).resolves.toMatchObject({ value: 'guest-house' });
    await expect(service.upsert(user, 'business.template', 'guest-house')).rejects.toMatchObject({ status: 403 });
    await expect(service.upsert(user, 'business.template', '')).rejects.toMatchObject({ status: 403 });
    expect(upsert).not.toHaveBeenCalled();
  });
});

