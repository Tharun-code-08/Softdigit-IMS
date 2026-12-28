import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { RecordAccess } from './record-access';
import { person } from './testing';

const employee = () => person({ role: 'EMPLOYEE', shopId: 's1' });

function setup(found: { material?: object | null; order?: object | null; product?: object | null; assigned?: boolean } = {}) {
  const prisma = {
    materialRequest: { findFirst: jest.fn().mockResolvedValue(found.material ?? null) },
    purchaseOrderHeader: { findFirst: jest.fn().mockResolvedValue(found.order ?? null) },
    goodsReceiptHeader: { findFirst: jest.fn().mockResolvedValue(found.order ?? null) },
    product: { findFirst: jest.fn().mockResolvedValue(found.product ?? null) },
    approvalRequest: { findFirst: jest.fn().mockResolvedValue(found.assigned ? { id: 'a1' } : null) },
  };
  return { prisma, access: new RecordAccess(prisma as never) };
}

describe('RecordAccess', () => {
  it.each(['MATERIAL_REQUEST', 'PURCHASE_ORDER', 'GOODS_RECEIPT', 'PRODUCT'] as const)(
    'answers not found for a %s of another company',
    async (type) => {
      await expect(setup().access.require(person(), type, 'r1')).rejects.toBeInstanceOf(NotFoundException);
    },
  );

  it('looks every record up inside the person’s company', async () => {
    const { prisma, access } = setup({ material: { shopId: 's1' }, order: { shopId: 's1' }, product: { id: 'r1' } });
    for (const type of ['MATERIAL_REQUEST', 'PURCHASE_ORDER', 'GOODS_RECEIPT', 'PRODUCT'] as const) {
      expect(await access.require(person(), type, 'r1')).toEqual({ companyId: 'co1' });
    }
    expect(prisma.materialRequest.findFirst.mock.calls[0][0].where).toEqual({ id: 'r1', companyId: 'co1' });
    expect(prisma.purchaseOrderHeader.findFirst.mock.calls[0][0].where).toEqual({ id: 'r1', shop: { companyId: 'co1' } });
    expect(prisma.goodsReceiptHeader.findFirst.mock.calls[0][0].where).toEqual({ id: 'r1', shop: { companyId: 'co1' } });
    expect(prisma.product.findFirst.mock.calls[0][0].where).toEqual({ id: 'r1', companyId: 'co1' });
  });

  it('refuses a record of a store the person may not use', async () => {
    const { access } = setup({ order: { shopId: 's2' } });
    await expect(access.require(employee(), 'PURCHASE_ORDER', 'r1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(access.require(employee(), 'GOODS_RECEIPT', 'r1')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('lets the assigned approver of a material request in from another store', async () => {
    const material = { shopId: 's2', approvalId: 'a1' };
    const assigned = setup({ material, assigned: true });
    await expect(assigned.access.require(employee(), 'MATERIAL_REQUEST', 'r1')).resolves.toEqual({ companyId: 'co1' });
    expect(assigned.prisma.approvalRequest.findFirst.mock.calls[0][0].where).toEqual({ id: 'a1', companyId: 'co1', assignedTo: 'u1' });
    await expect(setup({ material }).access.require(employee(), 'MATERIAL_REQUEST', 'r1')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('lets anyone who may see products see every product', async () => {
    const { access } = setup({ product: { id: 'r1' } });
    await expect(access.require(employee(), 'PRODUCT', 'r1')).resolves.toEqual({ companyId: 'co1' });
  });

  it('refuses an API key', async () => {
    const { access } = setup({ product: { id: 'r1' } });
    await expect(access.require(person({ apiKeyId: 'k1' }), 'PRODUCT', 'r1')).rejects.toBeInstanceOf(ForbiddenException);
  });
});
