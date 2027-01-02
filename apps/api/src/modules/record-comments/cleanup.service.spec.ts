import { CommentedRecordType } from '@prisma/client';
import { RecordCommentCleanupService } from './cleanup.service';

const NOW = new Date('2027-03-01T04:10:00Z');
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 24 * 3600_000);

type Row = Record<string, any>;

/** Enough of Prisma's filters for what the clean-up asks. */
function matches(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([field, wanted]) => {
    const value = row[field] ?? null;
    if (field === 'shop') return true;
    if (wanted === null || typeof wanted !== 'object' || wanted instanceof Date) return value === wanted;
    if ('in' in wanted) return wanted.in.includes(value);
    if ('not' in wanted) return value !== wanted.not;
    if ('lte' in wanted) return value !== null && value <= wanted.lte;
    if ('lt' in wanted) return value !== null && value < wanted.lt;
    if ('gt' in wanted) return value > wanted.gt;
    return true;
  });
}

function table(rows: Row[]) {
  return {
    rows,
    findMany: jest.fn(async ({ where, take }: Row = {}) =>
      rows.filter((row) => matches(row, where)).sort((a, b) => (a.id < b.id ? -1 : 1)).slice(0, take ?? rows.length)),
    groupBy: jest.fn(async ({ where }: Row) => [...new Set(rows.filter((row) => matches(row, where)).map((row) => row.companyId))].map((companyId) => ({ companyId }))),
    update: jest.fn(async ({ where, data }: Row) => Object.assign(rows.find((row) => row.id === where.id)!, data)),
    updateMany: jest.fn(async ({ where, data }: Row) => {
      const found = rows.filter((row) => matches(row, where));
      found.forEach((row) => Object.assign(row, data));
      return { count: found.length };
    }),
    delete: jest.fn(async ({ where }: Row) => rows.splice(rows.findIndex((row) => row.id === where.id), 1)[0]),
  };
}

const attachment = (over: Row) => ({ id: 'a1', companyId: 'co1', commentId: 'c1', storageKey: 'k1', deletedAt: null, fileRemovedAt: null, ...over });
const comment = (over: Row) => ({ id: 'c1', companyId: 'co1', recordType: 'PRODUCT', recordId: 'p1', orphanedAt: null, ...over });
const stored = (over: Row) => ({ id: 's1', companyId: 'co1', storageKind: 'assets_x', objectKey: 'k1', status: 'ACTIVE', createdAt: daysAgo(3), ...over });

/** Where each kind of record is kept. A new kind has to be named here and looked up by the clean-up. */
const TABLES: Record<CommentedRecordType, string> = {
  PRODUCT: 'product',
  MATERIAL_REQUEST: 'materialRequest',
  PURCHASE_ORDER: 'purchaseOrderHeader',
  GOODS_RECEIPT: 'goodsReceiptHeader',
  GOODS_ISSUE: 'goodsIssueHeader',
  SUPPLIER_RETURN: 'supplierReturn',
  STOCK_TRANSFER: 'stockTransferHeader',
  STOCKTAKE: 'stockCountSession',
  SALES_QUOTATION: 'salesQuotationHeader',
  SALES_ORDER: 'salesOrderHeader',
  DELIVERY_NOTE: 'deliveryNote',
  LEAD: 'crmLead',
  DEAL: 'crmDeal',
  TICKET: 'crmComplaint',
  SUPPLIER_BILL: 'supplierBillHeader',
  DAMAGED_STOCK: 'damagedStock',
};

function setup(seed: { comments?: Row[]; files?: Row[]; objects?: Row[]; products?: Row[]; orders?: Row[]; chats?: Row[]; forms?: Row[] } = {}) {
  const prisma = {
    recordComment: table(seed.comments ?? []),
    recordAttachment: table(seed.files ?? []),
    tenantStorageObject: table(seed.objects ?? []),
    product: table(seed.products ?? [{ id: 'p1', companyId: 'co1' }]),
    materialRequest: table([]),
    purchaseOrderHeader: table(seed.orders ?? []),
    goodsReceiptHeader: table([]),
    goodsIssueHeader: table([]),
    supplierReturn: table([]),
    stockTransferHeader: table([]),
    stockCountSession: table([]),
    salesQuotationHeader: table([]),
    salesOrderHeader: table([]),
    deliveryNote: table([]),
    crmLead: table([]),
    crmDeal: table([]),
    crmComplaint: table([]),
    supplierBillHeader: table([]),
    damagedStock: table([]),
    crmMessage: table(seed.chats ?? []),
    crmSubmissionFile: table(seed.forms ?? []),
  };
  const storage = { kind: () => 'assets_x', remove: jest.fn().mockResolvedValue(undefined) };
  const accounting = { remove: jest.fn(async (_company: string, _kind: string, _key: string, remove: () => Promise<unknown>) => remove()) };
  const service = new RecordCommentCleanupService(prisma as never, storage as never, accounting as never);
  const removedKeys = () => storage.remove.mock.calls.map(([key]) => key).sort();
  return { prisma, storage, accounting, service, removedKeys };
}

describe('RecordCommentCleanupService', () => {
  it('removes a file 30 days after it was deleted, not earlier', async () => {
    const { prisma, service, removedKeys } = setup({
      comments: [comment({})],
      files: [
        attachment({ id: 'old', storageKey: 'old-key', deletedAt: daysAgo(30) }),
        attachment({ id: 'new', storageKey: 'new-key', deletedAt: daysAgo(29) }),
        attachment({ id: 'live', storageKey: 'live-key' }),
      ],
    });
    expect(await service.run(NOW)).toEqual({ files: 1, comments: 0, failed: 0 });
    expect(removedKeys()).toEqual(['old-key']);
    expect(prisma.recordAttachment.rows.find((row) => row.id === 'old')!.fileRemovedAt).toEqual(NOW);
  });

  it('marks a comment whose record is gone and removes it with its files 30 days later', async () => {
    const { prisma, service, removedKeys } = setup({ comments: [comment({ recordId: 'gone' })], files: [attachment({})] });
    await service.run(NOW);
    expect(prisma.recordComment.rows[0].orphanedAt).toEqual(NOW);
    expect(removedKeys()).toEqual([]);

    await service.run(new Date(NOW.getTime() + 29 * 24 * 3600_000));
    expect(prisma.recordComment.rows).toHaveLength(1);

    expect(await service.run(new Date(NOW.getTime() + 30 * 24 * 3600_000))).toMatchObject({ comments: 1 });
    expect(removedKeys()).toEqual(['k1']);
    expect(prisma.recordComment.rows).toHaveLength(0);
  });

  it.each(Object.values(CommentedRecordType))('keeps a comment on a %s that is there, and marks one whose record is gone', async (type) => {
    const { prisma, service } = setup({
      comments: [comment({ id: 'kept', recordType: type, recordId: 'r1' }), comment({ id: 'lost', recordType: type, recordId: 'gone' })],
    });
    (prisma as unknown as Record<string, { rows: Row[] }>)[TABLES[type]].rows.push({ id: 'r1', companyId: 'co1' });

    await service.run(NOW);

    expect(prisma.recordComment.rows.map((row) => [row.id, row.orphanedAt])).toEqual([
      ['kept', null],
      ['lost', NOW],
    ]);
  });

  it('unmarks a comment whose record is there again', async () => {
    const { prisma, service } = setup({ comments: [comment({ orphanedAt: daysAgo(40) })] });
    await service.run(NOW);
    expect(prisma.recordComment.rows[0].orphanedAt).toBeNull();
    expect(prisma.recordComment.delete).not.toHaveBeenCalled();
  });

  it('keeps a comment on a purchase order that exists', async () => {
    const { prisma, service } = setup({
      comments: [comment({ recordType: 'PURCHASE_ORDER', recordId: 'po1', orphanedAt: null })],
      orders: [{ id: 'po1' }],
    });
    await service.run(NOW);
    expect(prisma.recordComment.rows[0].orphanedAt).toBeNull();
  });

  it('removes stored objects no comment knows of, once they are a day old', async () => {
    const { service, removedKeys } = setup({
      // A file of a CRM chat lies in the same storage: it is not a comment's, and stays.
      chats: [{ id: 'm1', companyId: 'co1', storageKey: 'chat' }],
      forms: [{ id: 'sf1', companyId: 'co1', storageKey: 'form' }],
      files: [attachment({})],
      comments: [comment({})],
      objects: [
        stored({}),
        stored({ id: 's2', objectKey: 'lost' }),
        stored({ id: 's3', objectKey: 'fresh', createdAt: daysAgo(0) }),
        stored({ id: 's4', objectKey: 'writing', status: 'WRITING' }),
        stored({ id: 's5', objectKey: 'recovery', status: 'RECOVERY' }),
        stored({ id: 's6', objectKey: 'other-kind', storageKind: 'assets_y' }),
        stored({ id: 's7', objectKey: 'chat' }),
        // So does the file of a form.
        stored({ id: 's8', objectKey: 'form' }),
        // Its removal broke off half-way: it is tried again.
        stored({ id: 's9', objectKey: 'half-gone', status: 'DELETING' }),
      ],
    });
    expect(await service.run(NOW)).toMatchObject({ files: 2, failed: 0 });
    expect(removedKeys().sort()).toEqual(['half-gone', 'lost']);
  });

  it('goes on after a file that cannot be removed', async () => {
    const { storage, prisma, service } = setup({
      comments: [comment({})],
      files: [attachment({ id: 'a1', storageKey: 'k1', deletedAt: daysAgo(31) }), attachment({ id: 'a2', storageKey: 'k2', deletedAt: daysAgo(31) })],
    });
    storage.remove.mockRejectedValueOnce(new Error('no access'));
    expect(await service.run(NOW)).toEqual({ files: 1, comments: 0, failed: 1 });
    expect(prisma.recordAttachment.rows.map((row) => row.fileRemovedAt)).toEqual([null, NOW]);
  });
});
