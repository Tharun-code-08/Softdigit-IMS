import { GUARDS_METADATA } from '@nestjs/common/constants';
import { PlatformAdminGuard } from '../platform/platform-admin.guard';
import { PlatformBusinessTemplateController } from './platform-business-template.controller';
import { PlatformBusinessTemplateService } from './platform-business-template.service';

const CO = '11111111-1111-4111-8111-111111111111';
const admin = { id: 'admin-1', email: 'ops@softdigit.test' } as never;

function build(current: string | null = null, company: object | null = { id: CO }) {
  const prisma = {
    company: { findUnique: jest.fn().mockResolvedValue(company) },
    companySetting: {
      findUnique: jest.fn().mockResolvedValue(current ? { value: current } : null),
      upsert: jest.fn().mockResolvedValue({}),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const service = new PlatformBusinessTemplateService(prisma as never);
  const audit = { logPlatformAction: jest.fn().mockResolvedValue(undefined) };
  const controller = new PlatformBusinessTemplateController(service, audit as never);
  return { prisma, service, audit, controller };
}

describe('PlatformBusinessTemplateService', () => {
  it('shows the current template, the ones it can be set to, and what Guest house switches on', async () => {
    const { service } = build('guest-house');
    const view = await service.view(CO);
    expect(view.template).toBe('guest-house');
    expect(view.options.map((o) => o.key)).toEqual(expect.arrayContaining(['retail', 'guest-house']));
    expect(view.behaviour['guest-house']).toContain('kg/g');
  });

  it('sets the template, and changes nothing when it is already that', async () => {
    const { service, prisma } = build('retail');
    const out = await service.set(CO, 'guest-house');
    expect(out.before).toBe('retail');
    expect(prisma.companySetting.upsert).toHaveBeenCalledWith(expect.objectContaining({ create: { companyId: CO, key: 'business.template', value: 'guest-house' }, update: { value: 'guest-house' } }));
    prisma.companySetting.upsert.mockClear();
    const same = build('guest-house');
    await same.service.set(CO, 'guest-house');
    expect(same.prisma.companySetting.upsert).not.toHaveBeenCalled();
  });

  it('takes a workspace back to none by removing the setting', async () => {
    const { service, prisma } = build('guest-house');
    const out = await service.set(CO, null);
    expect(prisma.companySetting.deleteMany).toHaveBeenCalledWith({ where: { companyId: CO, key: 'business.template' } });
    expect(out.view.template).toBeNull();
  });

  it('refuses a template that does not exist, and a workspace that does not exist, writing nothing', async () => {
    const { service, prisma } = build();
    await expect(service.set(CO, 'made-up')).rejects.toMatchObject({ status: 422 });
    await expect(build(null, null).service.set(CO, 'guest-house')).rejects.toMatchObject({ status: 404 });
    expect(prisma.companySetting.upsert).not.toHaveBeenCalled();
    expect(prisma.companySetting.deleteMany).not.toHaveBeenCalled();
  });
});

describe('PlatformBusinessTemplateController', () => {
  it('is for platform administrators only', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, PlatformBusinessTemplateController)).toContain(PlatformAdminGuard);
  });

  it('records who changed it, why, and from what, in the platform trail and the workspace\'s own', async () => {
    const { controller, audit } = build('retail');
    await controller.set(admin, CO, { template: 'guest-house', reason: 'Guest house client' });
    expect(audit.logPlatformAction).toHaveBeenCalledWith(expect.objectContaining({ userId: 'admin-1', companyId: CO, action: 'platform_business_template_set', reason: 'Guest house client', oldValues: { template: 'retail' }, extra: { template: 'guest-house' } }));
  });

  it('writes no audit entry when nothing changed', async () => {
    const { controller, audit } = build('guest-house');
    await controller.set(admin, CO, { template: 'guest-house', reason: 'Confirming' });
    expect(audit.logPlatformAction).not.toHaveBeenCalled();
  });
});
