import { SalesQuotationStatus } from '@prisma/client';
import { RequestContextStore } from '../../common/context/request-context';
import { SalesQuotationsService } from './sales-quotations.service';

const user = { id: 'user-1', companyId: 'c-1', role: 'ADMIN', shopIds: [] } as never;
const fromPhone = <T>(work: () => Promise<T>) => RequestContextStore.run({ requestId: 'r', client: 'mobile-app' }, work);

function setup(status: SalesQuotationStatus, crmDealId: string | null = null, email: string | null = null) {
  const row = {
    id: 'q-1',
    quoteNumber: 'QT-0001',
    status,
    shopId: 'shop-1',
    customerId: 'cust-1',
    totalValue: null,
    refusedAt: null,
    crmDealId,
    crmLeadId: null,
    portalToken: null,
    customer: { id: 'cust-1', customerName: 'Ravi', email },
    items: [],
  };
  const tx = {
    salesQuotationHeader: {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: jest.fn().mockResolvedValue({ ...row, status: SalesQuotationStatus.ACCEPTED }),
    },
    shop: { findUnique: jest.fn().mockResolvedValue({ companyId: 'c-1' }) },
  };
  // A quotation of no CRM deal is written without a transaction, so the sends go through these.
  const prisma = {
    salesQuotationHeader: {
      update: jest.fn(({ data }) => Promise.resolve({ ...row, ...data })),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: jest.fn().mockResolvedValue({ ...row, status: SalesQuotationStatus.SENT }),
    },
    $transaction: jest.fn(async (work: (db: typeof tx) => Promise<unknown>) => work(tx)),
  };
  const audit = { logTenant: jest.fn() };
  const outbox = { emit: jest.fn() };
  const whatsapp = {
    deliverableTo: jest.fn().mockResolvedValue('+919876543210'),
    queueAuto: jest.fn().mockResolvedValue(undefined),
    sendNow: jest.fn().mockResolvedValue({}),
  };
  const none = {} as never;
  const service = new SalesQuotationsService(prisma as never, none, none, none, none, none, none, none, none, audit as never, whatsapp as never, outbox as never);
  jest.spyOn(service, 'get').mockResolvedValue(row as never);
  return { service, tx, prisma, audit, outbox, whatsapp };
}

describe('a draft quotation the customer agreed to in person', () => {
  it('is accepted without being sent only when that is said, and written down', async () => {
    const { service, tx, audit } = setup(SalesQuotationStatus.DRAFT);
    await expect(service.accept(user, 'q-1')).rejects.toThrow('Only sent quotations');
    await expect(service.accept(user, 'q-1', { agreedInPerson: true })).resolves.toMatchObject({ status: 'ACCEPTED' });
    expect(tx.salesQuotationHeader.updateMany.mock.calls[0]![0].where).toEqual({ id: 'q-1', status: 'DRAFT' });
    expect(audit.logTenant).toHaveBeenCalledWith(user, expect.objectContaining({ newValues: { status: 'ACCEPTED', agreedInPerson: true } }), tx);
  });

  it('is refused when somebody else got to the draft first', async () => {
    const { service, tx } = setup(SalesQuotationStatus.DRAFT);
    tx.salesQuotationHeader.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.accept(user, 'q-1', { agreedInPerson: true })).rejects.toThrow('changed in the meantime');
  });
});

describe('deleting a draft quotation', () => {
  it('is only for drafts', async () => {
    const { service, tx } = setup(SalesQuotationStatus.SENT);
    await expect(service.remove(user, 'q-1')).rejects.toThrow('Only a draft');
    expect(tx.salesQuotationHeader.deleteMany).not.toHaveBeenCalled();
  });

  it('tells the CRM of its deal that it is cancelled, as it goes', async () => {
    const { service, tx, outbox, audit } = setup(SalesQuotationStatus.DRAFT, 'deal-1');
    await expect(service.remove(user, 'q-1')).resolves.toEqual({ id: 'q-1', deleted: true });
    expect(tx.salesQuotationHeader.deleteMany).toHaveBeenCalledWith({ where: { id: 'q-1', status: 'DRAFT' } });
    expect(outbox.emit).toHaveBeenCalledWith(tx, expect.objectContaining({ payload: expect.objectContaining({ dealId: 'deal-1', status: 'CANCELLED', deleted: true }) }));
    expect(audit.logTenant).toHaveBeenCalled();
  });
});

describe('sending from the phone app to a customer without an email', () => {
  it('needs only a connected number, and sends by hand', async () => {
    const { service, whatsapp } = setup(SalesQuotationStatus.DRAFT);
    const sent = await fromPhone(() => service.send(user, 'q-1'));
    expect(whatsapp.deliverableTo).toHaveBeenCalledWith('sales-quotation', 'q-1', { anyKind: true });
    expect(whatsapp.sendNow).toHaveBeenCalledWith('user-1', 'sales-quotation', 'q-1');
    expect(whatsapp.queueAuto).not.toHaveBeenCalled();
    expect(sent).toMatchObject({ whatsappDelivery: { to: '+919876543210' } });
  });

  it('keeps the website’s rule for everybody else', async () => {
    const { service, whatsapp } = setup(SalesQuotationStatus.DRAFT);
    await service.send(user, 'q-1');
    expect(whatsapp.deliverableTo).toHaveBeenCalledWith('sales-quotation', 'q-1', { anyKind: false });
    expect(whatsapp.queueAuto).toHaveBeenCalled();
    expect(whatsapp.sendNow).not.toHaveBeenCalled();
  });

  it('says on the quotation how it can go', async () => {
    await expect(setup(SalesQuotationStatus.DRAFT, null, 'ravi@example.com').service.view(user, 'q-1')).resolves.toMatchObject({ sendBy: 'email' });
    await expect(setup(SalesQuotationStatus.DRAFT).service.view(user, 'q-1')).resolves.toMatchObject({ sendBy: 'whatsapp' });
    const neither = setup(SalesQuotationStatus.DRAFT);
    neither.whatsapp.deliverableTo.mockResolvedValue(null);
    await expect(neither.service.view(user, 'q-1')).resolves.toMatchObject({ sendBy: 'none' });
  });
});
