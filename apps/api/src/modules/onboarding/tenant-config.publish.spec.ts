import { TenantConfigService } from './tenant-config.service';

const user = { id: 'u1', companyId: '11111111-1111-4111-8111-111111111111' } as never;

describe('TenantConfigService.publish', () => {
  it('publishes the template\'s configuration but does not set the company\'s business template (only the platform admin panel does)', async () => {
    const prisma = {
      tenantTemplateInstallation: {
        findMany: jest.fn().mockResolvedValue([{ id: 'i1', templateKey: 'guest-house', templateVersion: 1, installedAt: new Date() }]),
        updateMany: jest.fn(),
      },
      companySetting: { upsert: jest.fn() },
    };
    const publisher = { publish: jest.fn().mockResolvedValue({ version: { version: 4 }, changes: [] }) };
    const audit = { log: jest.fn() };
    const service = new TenantConfigService(prisma as never, {} as never, publisher as never, {} as never, {} as never, {} as never, audit as never);
    const result = await service.publish(user, { expectedBaseVersion: 3 });
    expect(result.templatesPublished).toEqual(['guest-house']);
    expect(prisma.tenantTemplateInstallation.updateMany).toHaveBeenCalled();
    expect(prisma.companySetting.upsert).not.toHaveBeenCalled();
  });
});
