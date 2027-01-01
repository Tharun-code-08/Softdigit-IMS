import { protectExport } from './export-policy';
import { TenantBackupService } from './tenant-backup.service';

type Row = Record<string, any>;

/** A database in which a restore makes receipts; every other table accepts whatever is done to it. */
function database(memberIds: string[]) {
  const receipts: Row[] = [];
  const tables: Record<string, Record<string, (args?: any) => Promise<unknown>>> = {
    shop: { findMany: async () => [{ id: 's1' }], findFirst: async () => ({ id: 's1' }), update: async () => ({ id: 's1' }) },
    companyMembership: { findMany: async () => memberIds.map((userId) => ({ userId })) },
    paymentReceipt: { create: async ({ data }: Row) => receipts.push(data) },
  };
  const usual: Record<string, unknown> = { findMany: [], findFirst: null, findUnique: null, count: 0, deleteMany: { count: 0 }, updateMany: { count: 0 } };
  const tx = new Proxy({} as Row, {
    get: (_target, model: string) =>
      model.startsWith('$')
        ? async () => []
        : new Proxy({} as Row, { get: (_t, method: string) => tables[model]?.[method] ?? (async () => (method in usual ? usual[method] : { id: `${model}-x` })) }),
  });
  return { tx, receipts };
}

describe('receipts in a backup', () => {
  const standing = { id: 'r1', shopId: 's1', invoiceId: 'i1', receiptNumber: 'RCPT-1', receiptDate: '2026-12-01T00:00:00.000Z', amount: '40', reversedAt: null, reversedById: null, reversalReason: null };
  const reversed = { ...standing, id: 'r2', receiptNumber: 'RCPT-2', reversedAt: '2026-12-02T09:30:00.000Z', reversedById: 'u-accountant', reversalReason: 'Entered twice' };

  async function restored(rows: Row[], memberIds: string[] = ['u-accountant']) {
    // What is kept in the file, and nothing beside it, is what comes back.
    const file = protectExport({
      company: { id: 'co1' },
      shops: [{ id: 's1', shopNumber: 'S1' }],
      customers: [{ id: 'cu1', shopId: 's1', customerName: 'Customer' }],
      invoices: [{ id: 'i1', shopId: 's1', customerId: 'cu1', invoiceNumber: 'INV-1', totalValue: '100', paidValue: '40' }],
      paymentReceipts: rows,
    });
    const { tx, receipts } = database(memberIds);
    await (new TenantBackupService({} as never) as any).applyTenantReplaceTx(tx, 'co1', file, 'u-restorer');
    return receipts.map(({ receiptNumber, reversedAt, reversedById, reversalReason }) => [receiptNumber, reversedAt, reversedById, reversalReason]);
  }

  it('come back reversed, with who did it and why', async () => {
    expect(await restored([standing, reversed])).toEqual([
      ['RCPT-1', null, null, null],
      ['RCPT-2', new Date('2026-12-02T09:30:00.000Z'), 'u-accountant', 'Entered twice'],
    ]);
  });

  it('name nobody who is not of this company, and an older file without these fields still restores', async () => {
    expect(await restored([reversed], [])).toEqual([['RCPT-2', new Date('2026-12-02T09:30:00.000Z'), null, 'Entered twice']]);
    const { reversedAt: _at, reversedById: _by, reversalReason: _why, ...older } = standing;
    expect(await restored([older])).toEqual([['RCPT-1', null, null, null]]);
  });
});
