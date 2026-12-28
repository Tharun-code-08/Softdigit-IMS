import { TenantBackupService } from './tenant-backup.service';

type Row = Record<string, any>;

/**
 * A database that keeps purchase orders, goods receipts, goods issues, sales orders and comments across restores; every other table accepts
 * whatever the restore does to it.
 */
function database() {
  const orders: Row[] = [{ id: 'po-backup', shopId: 's1', poNumber: 'PO-1' }];
  const receipts: Row[] = [{ id: 'gr-backup', shopId: 's1', grNumber: 'GR-1' }];
  const issues: Row[] = [{ id: 'gi-backup', shopId: 's1', giNumber: 'GI-1' }];
  const salesOrders: Row[] = [{ id: 'so-backup', shopId: 's1', soNumber: 'SO-1' }];
  const comments: Row[] = [
    { id: 'c1', companyId: 'co1', recordType: 'PURCHASE_ORDER', recordId: 'po-backup', orphanedAt: null },
    { id: 'c2', companyId: 'co1', recordType: 'GOODS_RECEIPT', recordId: 'gr-backup', orphanedAt: null },
    { id: 'c3', companyId: 'co1', recordType: 'PRODUCT', recordId: 'p1', orphanedAt: null },
    // Nothing restores this one: it stays where it is.
    { id: 'c4', companyId: 'co1', recordType: 'MATERIAL_REQUEST', recordId: 'mr1', orphanedAt: null },
    { id: 'c5', companyId: 'co1', recordType: 'GOODS_ISSUE', recordId: 'gi-backup', orphanedAt: null },
    { id: 'c6', companyId: 'co1', recordType: 'SALES_ORDER', recordId: 'so-backup', orphanedAt: null },
  ];
  let next = 0;
  const headers = (rows: Row[], prefix: string) => ({
    findMany: async () => [...rows],
    deleteMany: async () => ({ count: rows.splice(0).length }),
    create: async ({ data }: Row) => {
      const row = { ...data, id: `${prefix}-${++next}` };
      rows.push(row);
      return row;
    },
  });
  const tables: Record<string, Record<string, (args?: any) => Promise<unknown>>> = {
    shop: { findMany: async () => [{ id: 's1' }], findFirst: async () => ({ id: 's1' }), update: async () => ({ id: 's1' }) },
    product: { findMany: async () => [{ id: 'p1' }], findUnique: async () => ({ id: 'p1' }), update: async () => ({ id: 'p1' }) },
    purchaseOrderHeader: headers(orders, 'po'),
    goodsReceiptHeader: headers(receipts, 'gr'),
    goodsIssueHeader: headers(issues, 'gi'),
    salesOrderHeader: headers(salesOrders, 'so'),
    customer: { create: async () => ({ id: 'cu-new' }) },
    recordComment: {
      findMany: async () => comments.map((row) => ({ ...row })),
      updateMany: async ({ where, data }: Row) => {
        const found = comments.filter((row) => row.companyId === where.companyId && row.recordType === where.recordType && row.recordId === where.recordId);
        found.forEach((row) => Object.assign(row, data));
        return { count: found.length };
      },
    },
  };
  const usual: Record<string, unknown> = { findMany: [], findFirst: null, findUnique: null, count: 0, deleteMany: { count: 0 }, updateMany: { count: 0 } };
  const tx = new Proxy({} as Row, {
    get: (_target, model: string) =>
      model.startsWith('$')
        ? async () => []
        : new Proxy({} as Row, {
            get: (_t, method: string) => tables[model]?.[method] ?? (async () => (method in usual ? usual[method] : { id: `${model}-x` })),
          }),
  });
  return { tx, orders, receipts, issues, salesOrders, comments };
}

const PAYLOAD = {
  shops: [{ id: 's1', shopNumber: 'S1' }],
  products: [{ id: 'p1', productCode: 'P1' }],
  purchaseOrders: [{ id: 'po-backup', shopId: 's1', poNumber: 'PO-1' }],
  goodsReceipts: [{ id: 'gr-backup', shopId: 's1', grNumber: 'GR-1' }],
  goodsIssues: [{ id: 'gi-backup', shopId: 's1', giNumber: 'GI-1' }],
  customers: [{ id: 'cu1', shopId: 's1', customerName: 'Customer' }],
  salesOrders: [{ id: 'so-backup', shopId: 's1', soNumber: 'SO-1', customerId: 'cu1' }],
};

describe('restoring a backup', () => {
  const restore = (db: ReturnType<typeof database>) =>
    (new TenantBackupService({} as never) as any).applyTenantReplaceTx(db.tx, 'co1', PAYLOAD, 'u1');

  it('keeps comments on the restored order, receipt, goods issue and sales order, also when restored twice', async () => {
    const db = database();
    for (let time = 1; time <= 2; time += 1) {
      await restore(db);
      expect(db.comments[0].recordId).toBe(db.orders[0].id);
      expect(db.comments[1].recordId).toBe(db.receipts[0].id);
      expect(db.comments[2].recordId).toBe('p1');
      expect(db.comments[3].recordId).toBe('mr1');
      expect(db.comments[4].recordId).toBe(db.issues[0].id);
      expect(db.comments[5].recordId).toBe(db.salesOrders[0].id);
    }
    expect(db.orders[0].id).not.toBe('po-backup');
  });
});
