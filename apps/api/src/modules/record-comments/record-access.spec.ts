import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { leadNotFound } from '../crm/access/crm-access';
import { RecordAccess } from './record-access';
import { person } from './testing';

const employee = () => person({ role: 'EMPLOYEE', shopId: 's1' });

/** The documents that are simply one store's: their table, and how their company is found. */
const STORE_DOCUMENTS = [
  ['GOODS_ISSUE', 'goodsIssueHeader', { shop: { companyId: 'co1' } }, 'Goods issue not found'],
  ['SUPPLIER_RETURN', 'supplierReturn', { shop: { companyId: 'co1' } }, 'Return not found'],
  ['STOCKTAKE', 'stockCountSession', { companyId: 'co1' }, 'Stocktake not found'],
  ['SALES_QUOTATION', 'salesQuotationHeader', { shop: { companyId: 'co1' } }, 'Sales quotation not found'],
  ['SALES_ORDER', 'salesOrderHeader', { shop: { companyId: 'co1' } }, 'Sales order not found'],
  ['DELIVERY_NOTE', 'deliveryNote', { companyId: 'co1' }, 'Delivery note not found'],
  ['SUPPLIER_BILL', 'supplierBillHeader', { shop: { companyId: 'co1' } }, 'Supplier bill not found'],
  ['DAMAGED_STOCK', 'damagedStock', { shop: { companyId: 'co1' } }, 'Damage report not found'],
] as const;

const NEW_TYPES = [...STORE_DOCUMENTS.map(([type]) => type), 'STOCK_TRANSFER'] as const;

function setup(found: { material?: object | null; order?: object | null; product?: object | null; assigned?: boolean; document?: object | null; planRefuses?: boolean; lead?: boolean; commentsOff?: boolean } = {}) {
  const documents = () => ({ findFirst: jest.fn().mockResolvedValue(found.document ?? null) });
  const subscriptions = {
    assertFeatureForShop: jest.fn(async () => {
      if (found.planRefuses) throw new ForbiddenException('Upgrade your plan');
    }),
  };
  const prisma = {
    materialRequest: { findFirst: jest.fn().mockResolvedValue(found.material ?? null) },
    purchaseOrderHeader: { findFirst: jest.fn().mockResolvedValue(found.order ?? null) },
    goodsReceiptHeader: { findFirst: jest.fn().mockResolvedValue(found.order ?? null) },
    product: { findFirst: jest.fn().mockResolvedValue(found.product ?? null) },
    approvalRequest: { findFirst: jest.fn().mockResolvedValue(found.assigned ? { id: 'a1' } : null) },
    goodsIssueHeader: documents(),
    supplierReturn: documents(),
    stockTransferHeader: documents(),
    stockCountSession: documents(),
    salesQuotationHeader: documents(),
    salesOrderHeader: documents(),
    deliveryNote: documents(),
    supplierBillHeader: documents(),
    damagedStock: documents(),
  };
  const leads = {
    visible: jest.fn(async () => {
      if (!found.lead) throw leadNotFound();
      return { setup: { features: { comments: !found.commentsOff } } };
    }),
  };
  return { prisma, subscriptions, leads, access: new RecordAccess(prisma as never, subscriptions as never, leads as never) };
}

describe('RecordAccess', () => {
  it.each(['MATERIAL_REQUEST', 'PURCHASE_ORDER', 'GOODS_RECEIPT', 'PRODUCT'] as const)(
    'answers not found for a %s of another company',
    async (type) => {
      await expect(setup().access.require(person(), type, 'r1')).rejects.toBeInstanceOf(NotFoundException);
    },
  );

  it('looks every record up inside the person’s company', async () => {
    const { prisma, access } = setup({ material: { shopId: 's1' }, order: { shopId: 's1' }, product: { id: 'r1', plants: [{ shopId: 's1' }] } });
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

  it('opens a product to whoever has one of its stores, and to nobody of another store', async () => {
    const stocked = { id: 'r1', plants: [{ shopId: 's1' }, { shopId: 's3' }] };
    await expect(setup({ product: stocked }).access.require(employee(), 'PRODUCT', 'r1')).resolves.toEqual({ companyId: 'co1' });
    await expect(setup({ product: { id: 'r1', plants: [{ shopId: 's2' }] } }).access.require(employee(), 'PRODUCT', 'r1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('opens every product to an owner', async () => {
    const { access } = setup({ product: { id: 'r1', plants: [{ shopId: 's2' }] } });
    await expect(access.require(person(), 'PRODUCT', 'r1')).resolves.toEqual({ companyId: 'co1' });
  });

  it('refuses a support session, which is there to look at product data only', async () => {
    const { access } = setup({ product: { id: 'r1', plants: [{ shopId: 's1' }] } });
    await expect(access.require(person({ supportSessionId: 'sup1' }), 'PRODUCT', 'r1')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('refuses an API key', async () => {
    const { access } = setup({ product: { id: 'r1' } });
    await expect(access.require(person({ apiKeyId: 'k1' }), 'PRODUCT', 'r1')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it.each(NEW_TYPES)('answers not found for a %s of another company', async (type) => {
    await expect(setup().access.require(person(), type, 'r1')).rejects.toBeInstanceOf(NotFoundException);
  });

  it.each(STORE_DOCUMENTS)('opens a %s only to the people of its store', async (type, table, company, missing) => {
    const own = setup({ document: { shopId: 's1' } });
    await expect(own.access.require(employee(), type, 'r1')).resolves.toEqual({ companyId: 'co1' });
    expect(own.prisma[table].findFirst.mock.calls[0][0].where).toEqual({ id: 'r1', ...company });
    await expect(setup({ document: { shopId: 's2' } }).access.require(employee(), type, 'r1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(setup().access.require(employee(), type, 'r1')).rejects.toThrow(missing);
  });

  it('opens a stock transfer to the sending and to the receiving store, and to no other', async () => {
    const sending = setup({ document: { fromShopId: 's1', toShopId: 's2' } });
    await expect(sending.access.require(employee(), 'STOCK_TRANSFER', 'r1')).resolves.toEqual({ companyId: 'co1' });
    expect(sending.prisma.stockTransferHeader.findFirst.mock.calls[0][0].where).toEqual({ id: 'r1', fromShop: { companyId: 'co1' } });
    const receiving = setup({ document: { fromShopId: 's2', toShopId: 's1' } });
    await expect(receiving.access.require(employee(), 'STOCK_TRANSFER', 'r1')).resolves.toEqual({ companyId: 'co1' });
    const neither = setup({ document: { fromShopId: 's2', toShopId: 's3' } });
    await expect(neither.access.require(employee(), 'STOCK_TRANSFER', 'r1')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it.each([
    ['SALES_QUOTATION', 'sales_quotations'],
    ['SALES_ORDER', 'sales_orders'],
  ] as const)('asks the plan before opening a %s, as opening the record does', async (type, feature) => {
    const allowed = setup({ document: { shopId: 's1' } });
    await allowed.access.require(person(), type, 'r1');
    expect(allowed.subscriptions.assertFeatureForShop).toHaveBeenCalledWith('s1', feature);
    const refused = setup({ document: { shopId: 's1' }, planRefuses: true });
    await expect(refused.access.require(person(), type, 'r1')).rejects.toThrow('Upgrade your plan');
  });

  it('opens a lead to whoever the CRM lets see it, while its comments are on', async () => {
    const own = setup({ lead: true });
    await expect(own.access.require(employee(), 'LEAD', 'r1')).resolves.toEqual({ companyId: 'co1' });
    expect(own.leads.visible).toHaveBeenCalledWith(expect.objectContaining({ id: 'u1' }), 'r1');
    await expect(setup().access.require(person(), 'LEAD', 'r1')).rejects.toBeInstanceOf(NotFoundException);
    await expect(setup({ lead: true, commentsOff: true }).access.require(person(), 'LEAD', 'r1')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('does not ask the plan about the other documents', async () => {
    const { access, subscriptions } = setup({ document: { shopId: 's1' } });
    for (const type of ['GOODS_ISSUE', 'SUPPLIER_BILL', 'DAMAGED_STOCK'] as const) await access.require(person(), type, 'r1');
    expect(subscriptions.assertFeatureForShop).not.toHaveBeenCalled();
  });
});
