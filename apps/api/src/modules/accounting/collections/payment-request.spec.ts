import { DocumentEmailStatus, InvoiceStatus, Prisma, RoleName } from '@prisma/client';
import { MailRefusedError } from '../../../common/mail/mail-failure';
import { makeBusinessMail } from '../../business-mail/fake-outbox.testing';
import { CollectionsService } from './collections.service';

const user = { id: 'u1', companyId: 'co-1', role: RoleName.OWNER, shopId: null, tenantShopIds: ['s1'], permissions: [] } as never;
const invoice = {
  id: 'inv-1', invoiceNumber: 'INV-1', shopId: 's1', status: InvoiceStatus.ISSUED, dueDate: null,
  totalValue: new Prisma.Decimal(100), paidValue: new Prisma.Decimal(0), creditedValue: new Prisma.Decimal(0),
  customer: { customerName: 'Asha Stores', email: 'asha@example.com' },
};

const delivered = () => jest.fn().mockResolvedValue({ messageId: '<m1@x>', sentVia: 'relay' });

function setup(existing: string | null, sendTenantMail: jest.Mock = delivered()) {
  const request = { id: existing ?? 'pr-new', amount: new Prisma.Decimal(100), status: 'OPEN', invoice };
  const paymentRequest = { create: jest.fn().mockResolvedValue({ id: 'pr-new' }), findMany: jest.fn().mockResolvedValue([request]) };
  const tx = {
    $executeRaw: jest.fn().mockResolvedValue(1),
    idempotencyKey: { findUnique: jest.fn().mockResolvedValue(existing ? { result: { id: existing } } : null), upsert: jest.fn() },
    paymentRequest,
  };
  const prisma = {
    $transaction: async (work: (t: typeof tx) => unknown) => work(tx),
    invoiceHeader: { findFirst: jest.fn().mockResolvedValue(invoice) },
    company: { findUnique: jest.fn().mockResolvedValue({ companyName: 'Shop Co' }) },
    paymentRequest,
  };
  // The real mail service over an in-memory log: what it does with a key is part of what is tested.
  const { businessMail, outbox } = makeBusinessMail({ sendTenantMail });
  const audit = { logTenant: jest.fn() };
  const service = new CollectionsService(prisma as never, audit as never, {} as never, {} as never, businessMail, {} as never, {} as never);
  const send = (recipient?: string) => service.requestPayment(user, 'co-1', { invoiceId: 'inv-1', recipient }, 'k1');
  return { send, outbox, sendTenantMail, paymentRequest, tx, audit };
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
