import { DocumentDesignService } from './document-design.service';
import { defaultDesign } from './document-design';
import type { PrismaService } from '../../prisma/prisma.service';
import type { RequestUser } from '../types/request-user';

describe('Document design lifecycle and isolation', () => {
  const user = { id: 'owner', companyId: 'tenant-a', role: 'OWNER', tenantShopIds: ['branch-a'] } as RequestUser;
  const setup = () => {
    const records = new Map<string, { value: string }>();
    const setting = {
      findUnique: jest.fn(async ({ where }: { where: { companyId_key: { companyId: string; key: string } } }) => records.get(JSON.stringify(where.companyId_key)) ?? null),
      upsert: jest.fn(async ({ where, create }: { where: { companyId_key: unknown }; create: { value: string } }) => { records.set(JSON.stringify(where.companyId_key), create); return create; }),
      create: jest.fn(async ({ data }: { data: { companyId: string; key: string; value: string } }) => { records.set(JSON.stringify({ companyId: data.companyId, key: data.key }), data); return data; }),
    };
    const tx = { companySetting: setting, $executeRaw: jest.fn(), shop: { findFirst: jest.fn().mockResolvedValue({ id: 'branch-a' }) } };
    const db = { ...tx, $transaction: async (fn: (value: typeof tx) => unknown) => fn(tx) };
    return { service: new DocumentDesignService(db as unknown as PrismaService), records, tx };
  };
  it('drafts do not become active until published, and rollback preserves history', async () => {
    const { service } = setup();
    expect((await service.change(user, 'invoice', 'draft', defaultDesign)).active).toBeNull();
    await service.change(user, 'invoice', 'publish', null);
    await service.change(user, 'invoice', 'draft', { ...defaultDesign, footer: 'Second' });
    await service.change(user, 'invoice', 'publish', null);
    const rolled = await service.change(user, 'invoice', 'rollback', { version: 1 });
    expect(rolled.active).toBe(1); expect(rolled.versions).toHaveLength(2);
    expect(rolled.versions[0].design.footer).toBe('');
  });
  it('pins document design across later publish and rollback operations', async () => {
    const { service } = setup();
    await service.change(user, 'invoice', 'publish', null);
    expect(await service.forDocument('tenant-a', 'branch-a', 'invoice', 'doc')).toEqual(defaultDesign);
    await service.change(user, 'invoice', 'draft', { ...defaultDesign, footer: 'New' });
    await service.change(user, 'invoice', 'publish', null);
    expect(await service.forDocument('tenant-a', 'branch-a', 'invoice', 'doc')).toEqual(defaultDesign);
    expect((await service.forDocument('tenant-a', 'branch-a', 'invoice', 'other'))?.footer).toBe('New');
  });
  it('isolates tenant settings and rejects branch escape and non-admins', async () => {
    const { service } = setup();
    await service.change(user, 'invoice', 'publish', null);
    expect((await service.read({ ...user, companyId: 'tenant-b' }, 'invoice')).active).toBeNull();
    await expect(service.read(user, 'invoice', 'branch-b')).rejects.toThrow('Shop scope mismatch');
    await expect(service.read({ ...user, role: 'SHOP_USER' }, 'invoice')).rejects.toThrow('Tenant administrator');
    await expect(service.read({ ...user, companyId: null }, 'invoice')).rejects.toThrow();
  });
  it('selects a published branch override before a company template', async () => {
    const { service } = setup();
    await service.change(user, 'invoice', 'publish', null);
    await service.change(user, 'invoice', 'draft', { ...defaultDesign, footer: 'Branch' }, 'branch-a');
    await service.change(user, 'invoice', 'publish', null, 'branch-a');
    expect((await service.forDocument('tenant-a', 'branch-a', 'invoice', 'doc'))?.footer).toBe('Branch');
  });
  it('preview uses draft text without creating a historical binding', async () => {
    const { service, tx } = setup();
    const draft = { ...defaultDesign, footer: 'Preview only' };
    const result = await service.preview(user, 'invoice', draft, () => service.forDocument('tenant-a', 'branch-a', 'invoice', 'doc'));
    expect(result).toEqual(draft);
    expect(tx.companySetting.create).not.toHaveBeenCalled();
    expect(service.isPreview).toBe(false);
    expect(await service.forDocument('tenant-a', 'branch-a', 'invoice', 'doc')).toBeNull();
  });
  it('pins the default layout even after the first template is published', async () => {
    const { service } = setup();
    expect(await service.forDocument('tenant-a', 'branch-a', 'invoice', 'doc')).toBeNull();
    await service.change(user, 'invoice', 'publish', null);
    expect(await service.forDocument('tenant-a', 'branch-a', 'invoice', 'doc')).toBeNull();
  });
});
