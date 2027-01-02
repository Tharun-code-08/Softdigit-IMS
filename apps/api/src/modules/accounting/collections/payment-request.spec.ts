import { DocumentEmailStatus, InvoiceStatus, Prisma, RoleName } from '@prisma/client';
import { MailRefusedError } from '../../../common/mail/mail-failure';
import { makeBusinessMail } from '../../business-mail/fake-outbox.testing';
import { RECORD_CHANGED } from '../../../common/utils/record-version';
import { CollectionsService, type RequestAsSeen } from './collections.service';

const user = { id: 'u1', companyId: 'co-1', role: RoleName.OWNER, shopId: null, tenantShopIds: ['s1'], permissions: [] } as never;
const invoice = {
  id: 'inv-1', invoiceNumber: 'INV-1', shopId: 's1', customerId: 'cus-1', status: InvoiceStatus.ISSUED, dueDate: null,
  totalValue: new Prisma.Decimal(100), paidValue: new Prisma.Decimal(0), creditedValue: new Prisma.Decimal(0),
  customer: { customerName: 'Asha Stores', email: 'asha@example.com' },
};

const delivered = () => jest.fn().mockResolvedValue({ messageId: '<m1@x>', sentVia: 'relay' });

function setup(existing: string | null, sendTenantMail: jest.Mock = delivered(), over: { invoice?: Record<string, unknown>; lastRequest?: string; optedOut?: boolean; stoppedInCrm?: boolean; suppressed?: string[] } = {}) {
  const request = { id: existing ?? 'pr-new', amount: new Prisma.Decimal(100), status: 'OPEN', invoice };
  const paymentRequest = { create: jest.fn().mockResolvedValue({ id: 'pr-new' }), findMany: jest.fn().mockResolvedValue([request]), findFirst: jest.fn().mockResolvedValue(over.lastRequest ? { id: over.lastRequest } : null) };
  const tx = {
    $executeRaw: jest.fn().mockResolvedValue(1),
    idempotencyKey: { findUnique: jest.fn().mockResolvedValue(existing ? { result: { id: existing } } : null), upsert: jest.fn() },
    paymentRequest,
  };
  const prisma = {
    $transaction: async (work: (t: typeof tx) => unknown) => work(tx),
    invoiceHeader: { findFirst: jest.fn().mockResolvedValue({ ...invoice, ...over.invoice }) },
    customerContactChannel: { findFirst: jest.fn().mockResolvedValue(over.optedOut ? { id: 'channel-1' } : null) },
    crmContactPermission: { findFirst: jest.fn().mockResolvedValue(over.stoppedInCrm ? { given: false } : null) },
    company: { findUnique: jest.fn().mockResolvedValue({ companyName: 'Shop Co' }) },
    paymentRequest,
  };
  // The real mail service over an in-memory log: what it does with a key is part of what is tested.
  const { businessMail, outbox } = makeBusinessMail({ sendTenantMail }, { suppressed: over.suppressed });
  const audit = { logTenant: jest.fn() };
  const service = new CollectionsService(prisma as never, audit as never, {} as never, {} as never, businessMail, {} as never, {} as never);
  const send = (recipient?: string) => service.requestPayment(user, 'co-1', { invoiceId: 'inv-1', recipient }, 'k1');
  const sendAsSeen = (seen: RequestAsSeen, dto: { amount?: number; recipient?: string } = {}) => service.requestPayment(user, 'co-1', { invoiceId: 'inv-1', ...dto }, 'k1', seen);
  return { send, sendAsSeen, outbox, sendTenantMail, paymentRequest, prisma, tx, audit };
}

describe('a payment request sent with a key', () => {
  it('mails once under the key and remembers the request', async () => {
    const { send, outbox, sendTenantMail, tx, audit } = setup(null);
    await expect(send()).resolves.toMatchObject({ id: 'pr-new' });
    expect(sendTenantMail).toHaveBeenCalledTimes(1);
    expect(outbox.rows.map((r) => r.idempotencyKey)).toEqual(['payment-request:inv-1:k1']);
    expect(tx.idempotencyKey.upsert.mock.calls[0][0].create.result).toEqual({ id: 'pr-new' });
    expect(audit.logTenant).toHaveBeenCalledTimes(1);
  });

  it('gives the first request back without another mail', async () => {
    const { send, sendTenantMail, paymentRequest } = setup('pr-1');
    await expect(send()).resolves.toMatchObject({ id: 'pr-1' });
    expect(sendTenantMail).not.toHaveBeenCalled();
    expect(paymentRequest.create).not.toHaveBeenCalled();
  });

  it('tries again under the same key after a mail that failed for good, to the address now given', async () => {
    const sendTenantMail = delivered().mockRejectedValueOnce(new MailRefusedError('CAP_REACHED', 'Daily limit reached'));
    const { send, outbox, paymentRequest } = setup(null, sendTenantMail);
    await expect(send()).rejects.toThrow('Daily limit reached');
    expect(paymentRequest.create).not.toHaveBeenCalled();

    await expect(send('accounts@example.com')).resolves.toMatchObject({ id: 'pr-new' });
    expect(sendTenantMail.mock.calls[1][1].to).toBe('accounts@example.com');
    expect(outbox.rows.map((r) => [r.status, r.idempotencyKey])).toEqual([
      [DocumentEmailStatus.FAILED, null],
      [DocumentEmailStatus.SENT, 'payment-request:inv-1:k1'],
    ]);
    expect(paymentRequest.create).toHaveBeenCalledTimes(1);
    expect(paymentRequest.create.mock.calls[0][0].data.recipient).toBe('accounts@example.com');
  });

  it('records nothing for a send again while the first mail of the key is still going out', async () => {
    let started!: () => void;
    let refuse!: (error: Error) => void;
    const sending = new Promise<void>((resolve) => (started = resolve));
    const sendTenantMail = jest.fn(
      () =>
        new Promise((_resolve, reject) => {
          refuse = reject;
          started();
        }),
    );
    const { send, outbox, paymentRequest } = setup(null, sendTenantMail);
    const refused = expect(send()).rejects.toThrow('Daily limit reached');
    await sending;

    await expect(send()).rejects.toMatchObject({ response: { code: 'SAVE_IN_PROGRESS' } });
    refuse(new MailRefusedError('CAP_REACHED', 'Daily limit reached'));
    await refused;
    expect(paymentRequest.create).not.toHaveBeenCalled();
    expect(sendTenantMail).toHaveBeenCalledTimes(1);
    expect(outbox.rows).toHaveLength(1);
  });
});

describe('a customer who wants no mail', () => {
  it.each<[string, Parameters<typeof setup>[2], string]>([
    ['said stop on their record', { optedOut: true }, 'asked not to get emails'],
    ['said stop to staff in the CRM', { stoppedInCrm: true }, 'asked not to get emails'],
    ['has an address that bounced', { suppressed: ['asha@example.com'] }, 'no longer receives email'],
  ])('is not asked when they %s', async (_why, over, words) => {
    const h = setup(null, undefined, over);
    await expect(h.send()).rejects.toThrow(words);
    expect(h.sendTenantMail).not.toHaveBeenCalled();
    expect(h.outbox.rows).toHaveLength(0);
    expect(h.paymentRequest.create).not.toHaveBeenCalled();
  });

  it('is looked for by the customer and by the address the mail goes to', async () => {
    const h = setup(null);
    await h.send('Accounts@Example.com');
    expect(h.prisma.customerContactChannel.findFirst.mock.calls[0]![0].where).toMatchObject({
      companyId: 'co-1', channel: 'EMAIL', consentState: 'OPTED_OUT', OR: [{ customerId: 'cus-1' }, { address: { equals: 'accounts@example.com', mode: 'insensitive' } }],
    });
  });
});

describe('a request that a person was shown before', () => {
  const seen: RequestAsSeen = { open: '100.00', recipient: 'asha@example.com', lastRequestId: null };
  const changed = { response: { code: RECORD_CHANGED } };

  it('goes out as it was shown', async () => {
    const h = setup(null);
    await expect(h.sendAsSeen(seen)).resolves.toMatchObject({ id: 'pr-new' });
    expect(h.sendTenantMail).toHaveBeenCalledTimes(1);
  });

  it('does not go out when another amount is open now, also by a credit', async () => {
    const h = setup(null, undefined, { invoice: { creditedValue: new Prisma.Decimal(40) } });
    await expect(h.sendAsSeen(seen)).rejects.toMatchObject(changed);
    // A part that was asked for may be what was paid meanwhile.
    await expect(h.sendAsSeen(seen, { amount: 40 })).rejects.toMatchObject(changed);
    expect(h.sendTenantMail).not.toHaveBeenCalled();
    await expect(h.sendAsSeen({ ...seen, open: '60.00' }, { amount: 40 })).resolves.toMatchObject({ id: 'pr-new' });
  });

  it('does not go out when somebody else asked for the same bill meanwhile', async () => {
    const h = setup(null, undefined, { lastRequest: 'pr-of-a-colleague' });
    await expect(h.sendAsSeen(seen)).rejects.toMatchObject(changed);
    await expect(h.sendAsSeen({ ...seen, lastRequestId: 'pr-before' })).rejects.toMatchObject(changed);
    expect(h.sendTenantMail).not.toHaveBeenCalled();
    await expect(h.sendAsSeen({ ...seen, lastRequestId: 'pr-of-a-colleague' })).resolves.toMatchObject({ id: 'pr-new' });
    expect(h.sendTenantMail).toHaveBeenCalledTimes(1);
  });

  it('asks nothing about earlier requests on the page, where a person may ask again', async () => {
    const h = setup(null, undefined, { lastRequest: 'pr-before' });
    await expect(h.send()).resolves.toMatchObject({ id: 'pr-new' });
  });

  it('does not go to an address that was not shown', async () => {
    const h = setup(null, undefined, { invoice: { customer: { customerName: 'Asha Stores', email: 'other@example.com' } } });
    await expect(h.sendAsSeen(seen)).rejects.toMatchObject(changed);
    expect(h.sendTenantMail).not.toHaveBeenCalled();
  });

  it('is given back when it went out before, whatever has changed since', async () => {
    const h = setup('pr-1', undefined, { invoice: { creditedValue: new Prisma.Decimal(100) } });
    await expect(h.sendAsSeen(seen)).resolves.toMatchObject({ id: 'pr-1' });
    expect(h.sendTenantMail).not.toHaveBeenCalled();
  });
});
