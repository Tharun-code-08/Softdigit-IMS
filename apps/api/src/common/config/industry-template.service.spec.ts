import { TenantContext } from '../tenant/tenant-context';
import { IndustryTemplateService } from './industry-template.service';

const COMPANY = '11111111-1111-4111-8111-111111111111';

describe('IndustryTemplateService', () => {
  const prisma = {
    industryTemplate: { findMany: jest.fn(async () => []), findFirst: jest.fn(async () => null), create: jest.fn(async ({ data }: any) => ({ id: 't1', ...data })), upsert: jest.fn() },
    templateVersion: { findFirst: jest.fn(async () => null), create: jest.fn(async ({ data }: any) => ({ id: 'v1', ...data })) },
    templateInstallation: { upsert: jest.fn(async () => ({ id: 'i1' })) },
    companySetting: { upsert: jest.fn(async () => ({})) },
  };
  const publisher = { compileDraft: jest.fn(async () => ({ baseVersion: 3, snapshot: {}, issues: [], changes: [] })), importDrafts: jest.fn(async () => ({ baseVersion: 3, snapshot: {}, issues: [], changes: [] })) };
  const service = new IndustryTemplateService(prisma as never, publisher as never);
  beforeEach(() => jest.clearAllMocks());

  it('previews a reviewed template without changing drafts', async () => {
    const result = await service.preview(COMPANY, 'retail');
    expect(result.valid).toBe(true);
    expect(result.leavesPublishedConfigUntouched).toBe(true);
    expect(publisher.compileDraft).toHaveBeenCalledWith(COMPANY);
    expect(publisher.importDrafts).not.toHaveBeenCalled();
  });

  it('installs only selected modules into drafts and records the installation', async () => {
    const result = await service.install(COMPANY, 'retail', 1, 'user-1', ['modules.products']);
    expect(result.publishedConfigChanged).toBe(false);
    expect(result.appliedToDraft).toEqual(['products']);
    expect(publisher.importDrafts).toHaveBeenCalledWith(expect.objectContaining({ companyId: COMPANY, actorId: 'user-1', draft: expect.objectContaining({ mode: 'merge' }) }));
    expect(prisma.templateInstallation.upsert).toHaveBeenCalled();
    // The workspace cannot change its business template by installing one: only the platform admin panel sets it.
    expect(prisma.companySetting.upsert).not.toHaveBeenCalled();
  });

  it('installing the Guest house template fills the drafts but does not switch on its behaviour', async () => {
    await service.install(COMPANY, 'guest-house', 1, 'user-1');
    expect(prisma.companySetting.upsert).not.toHaveBeenCalled();
  });

  it('offers the Guest house template', async () => {
    expect((await service.list(COMPANY)).map((t) => t.key)).toContain('guest-house');
    expect((await service.get(COMPANY, 'guest-house')).metadata).toEqual(expect.objectContaining({ label: 'Guest house' }));
    expect((await service.preview(COMPANY, 'guest-house')).valid).toBe(true);
  });

  it('stores a built-in template as a shared row with system access, and records the install as the company', async () => {
    const seen: Record<string, boolean | undefined> = {};
    prisma.industryTemplate.create.mockImplementationOnce(async ({ data }: any) => { seen.template = TenantContext.get()?.systemAccess; return { id: 't1', ...data }; });
    prisma.templateVersion.create.mockImplementationOnce(async ({ data }: any) => { seen.version = TenantContext.get()?.systemAccess; return { id: 'v1', ...data }; });
    prisma.templateInstallation.upsert.mockImplementationOnce(async () => { seen.install = TenantContext.get()?.systemAccess; return { id: 'i1' }; });
    await TenantContext.run({ companyId: COMPANY, inRLSTx: false, systemAccess: false }, () => service.install(COMPANY, 'guest-house', 1, 'user-1'));
    expect(prisma.industryTemplate.create).toHaveBeenCalledWith({ data: expect.objectContaining({ ownerCompanyId: null, visibility: 'GLOBAL', templateKey: 'guest-house' }) });
    expect(seen).toEqual({ template: true, version: true, install: false });
  });
});
