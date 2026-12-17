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
    // The installed template becomes the company's business template.
    expect(prisma.companySetting.upsert).toHaveBeenCalledWith(expect.objectContaining({ create: { companyId: COMPANY, key: 'business.template', value: 'retail' }, update: { value: 'retail' } }));
  });

  it('offers the Guest house template', async () => {
    expect((await service.list(COMPANY)).map((t) => t.key)).toContain('guest-house');
    expect((await service.get(COMPANY, 'guest-house')).metadata).toEqual(expect.objectContaining({ label: 'Guest house' }));
    expect((await service.preview(COMPANY, 'guest-house')).valid).toBe(true);
  });
});
