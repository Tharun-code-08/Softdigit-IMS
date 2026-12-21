import { ConflictException, NotFoundException } from '@nestjs/common';
import { ProductCategoriesService, STARTER_CATEGORIES, codeFromName, skuPrefixFromName } from './product-categories.service';

const user = { id: 'u1', companyId: 'co', role: 'OWNER' } as any;

function row(over: Record<string, unknown>) {
  return { id: 'id', companyId: 'co', name: 'Grocery', code: 'GROC', skuPrefix: 'GRC', description: null, defaultHsnCode: null, sortOrder: 0, deletedAt: null, ...over };
}

function setup(rows: any[] = [], all: any[] = rows) {
  const productCategory = {
    findMany: jest.fn().mockImplementation(({ where }: any) => Promise.resolve(where.deletedAt === null ? rows : all)),
    count: jest.fn().mockResolvedValue(all.length),
    create: jest.fn().mockImplementation(({ data }: any) => Promise.resolve(row({ id: 'new', ...data }))),
    createMany: jest.fn().mockImplementation(({ data }: any) => Promise.resolve({ count: data.length })),
    findFirst: jest.fn(),
    update: jest.fn().mockImplementation(({ data }: any) => Promise.resolve(row({ id: 'id', ...data }))),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
  };
  return { service: new ProductCategoriesService({ productCategory } as any), productCategory };
}

describe('category codes', () => {
  it('works a code and a free SKU prefix out of the name', () => {
    expect(codeFromName('Fresh fruit')).toBe('FRES');
    expect(codeFromName('Tea')).toBe('TEAX');
    expect(skuPrefixFromName('Grocery', [])).toBe('GRO');
    expect(skuPrefixFromName('Grocery', ['gro'])).toBe('GR2');
  });
});

describe('ProductCategoriesService', () => {
  it('gives a company that never had categories the starter list', async () => {
    const { service, productCategory } = setup([], []);
    await service.list(user);
    expect(productCategory.createMany).toHaveBeenCalledTimes(1);
    const data = productCategory.createMany.mock.calls[0][0].data;
    expect(data.map((d: any) => d.name)).toEqual(STARTER_CATEGORIES.map((c) => c.name));
    expect(data.every((d: any) => d.companyId === 'co')).toBe(true);
  });

  it('keeps an empty list for a company that deleted every category', async () => {
    const { service, productCategory } = setup([], [row({ deletedAt: new Date() })]);
    await expect(service.list(user)).resolves.toEqual([]);
    expect(productCategory.createMany).not.toHaveBeenCalled();
  });

  it('refuses a second category with the same name or code, ignoring case', async () => {
    const { service } = setup([row({})]);
    await expect(service.create(user, { name: 'grocery' })).rejects.toBeInstanceOf(ConflictException);
    await expect(service.create(user, { name: 'Groceries', code: 'groc' })).rejects.toBeInstanceOf(ConflictException);
  });

  it('adds a category after the others, with code and prefix worked out when left out', async () => {
    const { service, productCategory } = setup([row({ sortOrder: 4 })]);
    const created = await service.create(user, { name: ' Bakery ', defaultHsnCode: '1905' });
    expect(productCategory.create.mock.calls[0][0].data).toMatchObject({ companyId: 'co', name: 'Bakery', code: 'BAKE', skuPrefix: 'BAK', sortOrder: 5, defaultHsnCode: '1905' });
    expect(created).toMatchObject({ name: 'Bakery', code: 'BAKE', defaultHsnCode: '1905' });
  });

  it('imports only names the company has not used, live or deleted, keeping codes free', async () => {
    const live = [row({ name: 'Grocery', code: 'GROC', skuPrefix: 'GRC' })];
    const all = [...live, row({ id: 'gone', name: 'Toys', code: 'TOYS', skuPrefix: 'TOY', deletedAt: new Date() })];
    const { service, productCategory } = setup(live, all);
    const result = await service.import(user, [
      { name: 'grocery', code: 'GROC', skuPrefix: 'GRC' },
      { name: 'Toys', code: 'TOYS', skuPrefix: 'TOY' },
      { name: 'Garden', code: 'GROC', skuPrefix: 'GRC', defaultHsnCode: '12' },
    ]);
    const data = productCategory.createMany.mock.calls[0][0].data;
    expect(data).toHaveLength(1);
    expect(data[0]).toMatchObject({ name: 'Garden', code: 'GROC2', skuPrefix: 'GAR', defaultHsnCode: null });
    expect(result.added).toBe(1);
  });

  it('deletes by marking the row, and says when there is nothing to delete', async () => {
    const { service, productCategory } = setup();
    await service.remove(user, 'id');
    expect(productCategory.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'id', companyId: 'co', deletedAt: null }, data: expect.objectContaining({ deletedAt: expect.any(Date) }) }));
    productCategory.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(service.remove(user, 'other')).rejects.toBeInstanceOf(NotFoundException);
  });

  describe('the stock account a category posts to', () => {
    function accountingSetup(glAccount?: object) {
      const { service, productCategory } = setup();
      if (glAccount) (service as any).prisma.glAccount = glAccount;
      return { service, productCategory };
    }

    it('maps a category to an active Stock account of the chart', async () => {
      const glAccount = { findFirst: jest.fn().mockResolvedValue({ id: 'acc-stock' }) };
      const { service, productCategory } = accountingSetup(glAccount);
      await service.create(user, { name: 'Finished Goods', stockAccountId: 'acc-stock' } as any);
      const data = productCategory.create.mock.calls[0][0].data;
      expect(glAccount.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: 'acc-stock', companyId: 'co', accountType: 'STOCK', isGroup: false, isActive: true, isFrozen: false }) }));
      expect(data).toMatchObject({ stockAccountId: 'acc-stock' });
    });

    it('leaves the mapping out when the category names none', async () => {
      const { service, productCategory } = accountingSetup();
      await service.create(user, { name: 'Finished Goods' } as any);
      expect(productCategory.create.mock.calls[0][0].data).toMatchObject({ stockAccountId: null });
    });

    it('refuses an account that is not an active postable Stock account', async () => {
      const glAccount = { findFirst: jest.fn().mockResolvedValue(null) };
      const { service } = accountingSetup(glAccount);
      await expect(service.create(user, { name: 'Finished Goods', stockAccountId: 'acc-other' } as any)).rejects.toThrow('active, postable Stock account');
    });

    it('an update that names null clears the mapping; one that names nothing leaves it', async () => {
      const glAccount = { findFirst: jest.fn().mockResolvedValue({ id: 'acc-stock' }) };
      const { service, productCategory } = accountingSetup(glAccount);
      productCategory.findFirst.mockResolvedValue(row({}));
      await service.update(user, 'id', { stockAccountId: null } as any);
      expect(productCategory.update.mock.calls[0][0].data).toMatchObject({ stockAccountId: null });
      await service.update(user, 'id', { description: 'kept' } as any);
      expect((productCategory.update.mock.calls[1][0].data as any).stockAccountId).toBeUndefined();
    });
  });
});
