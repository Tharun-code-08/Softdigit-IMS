import { NoteDocumentsService } from './note-documents.service';
import { draftBlockers, type ReadingDraft } from './reading-draft';

const locations = [
  { code: 'BACK', name: 'Back store' },
  { code: 'FRONT', name: null },
];

function setup(found = locations) {
  const prisma = { storageLocation: { findMany: jest.fn().mockResolvedValue(found) } };
  const none = {} as never;
  return new NoteDocumentsService(prisma as never, none, none, none, none, none);
}

const draft = () =>
  ({
    action: 'add_products',
    shop: { id: 's', number: 'HQ-001', name: 'HQ' },
    supplier: { id: null, name: null },
    lines: [{ index: 1, name: 'Soap', isNew: true, productId: null, sellingPrice: 30, doubts: [] }],
  }) as unknown as ReadingDraft;

const user = { companyId: 'c' } as never;

describe('the customer of a sales order or quotation', () => {
  it('is found by name among the customers of the shop it is for', async () => {
    const findFirst = jest.fn().mockResolvedValue({ id: 'cust-1', customerName: 'Meena Stores' });
    const none = {} as never;
    const service = new NoteDocumentsService({ customer: { findFirst }, storageLocation: { findMany: jest.fn().mockResolvedValue([]) } } as never, none, none, none, none, none);
    const d = { ...draft(), action: 'sales_order', customer: { id: null, name: 'meena stores', phone: null, gstin: null } } as unknown as ReadingDraft;

    await service.annotate(user, d);

    expect(d.customer).toMatchObject({ id: 'cust-1', name: 'Meena Stores' });
    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ shopId: 's' }) }));
  });
});

describe('a draft’s customer matched to another shop of the company', () => {
  const service = (findFirst: jest.Mock) => {
    const none = {} as never;
    return new NoteDocumentsService({ customer: { findFirst }, storageLocation: { findMany: jest.fn().mockResolvedValue([]) } } as never, none, none, none, none, none);
  };
  const matched = () => ({ ...draft(), action: 'sales_order', customer: { id: 'cust-a', name: 'Kumar Stores Pvt', said: 'Kumar Stores', phone: null, gstin: null } }) as unknown as ReadingDraft;

  it('is shown as new, under the name as it was written', async () => {
    const findFirst = jest.fn().mockResolvedValue(null);
    const d = matched();

    await service(findFirst).annotate(user, d);

    expect(d.customer).toEqual({ id: null, name: 'Kumar Stores', phone: null, gstin: null });
    expect(findFirst).toHaveBeenNthCalledWith(1, expect.objectContaining({ where: { id: 'cust-a', shopId: 's', isActive: true } }));
  });

  it('is bound to this shop’s own record of that name', async () => {
    const findFirst = jest.fn().mockResolvedValueOnce(null).mockResolvedValue({ id: 'cust-b', customerName: 'Kumar Stores' });
    const d = matched();

    await service(findFirst).annotate(user, d);

    expect(d.customer).toMatchObject({ id: 'cust-b', name: 'Kumar Stores' });
  });

  it('is left as it is when the record is this shop’s', async () => {
    const findFirst = jest.fn().mockResolvedValue({ id: 'cust-a' });
    const d = matched();

    await service(findFirst).annotate(user, d);

    expect(d.customer).toMatchObject({ id: 'cust-a', name: 'Kumar Stores Pvt', said: 'Kumar Stores' });
    expect(findFirst).toHaveBeenCalledTimes(1);
  });

  it('is dropped for a delivery note too, so its shop is asked for', async () => {
    const findFirst = jest.fn().mockResolvedValue(null);
    const d = { ...matched(), action: 'delivery_note' } as unknown as ReadingDraft;

    await service(findFirst).annotate(user, d);

    expect(d.customer).toEqual({ id: null, name: 'Kumar Stores', phone: null, gstin: null });
  });
});

describe('where new products are stored', () => {
  it('asks when the warehouse has several locations, and blocks approval until one is chosen', async () => {
    const d = draft();
    await setup().annotate(user, d);
    expect(d.asks?.[0]?.options).toEqual([{ id: 'BACK', label: 'Back store' }, { id: 'FRONT', label: 'FRONT' }]);
    expect(draftBlockers(d).map((b) => b.text).join()).toContain('Where should the new products be stored?');
  });

  it('keeps the choice already made', async () => {
    const d = draft();
    const service = setup();
    await service.annotate(user, d);
    d.asks![0]!.chosen = d.asks![0]!.options[1]!;
    await service.annotate(user, d);
    expect(d.asks![0]!.chosen?.id).toBe('FRONT');
    expect(draftBlockers(d)).toEqual([]);
  });

  it('fills in the only location, so nothing is asked', async () => {
    const d = draft();
    await setup(locations.slice(0, 1)).annotate(user, d);
    expect(d.asks?.[0]?.chosen?.id).toBe('BACK');
    expect(draftBlockers(d)).toEqual([]);
  });
});
