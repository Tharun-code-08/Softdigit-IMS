import { SalesQuotationStatus } from '@prisma/client';
import { MOBILE_APP_CLIENT } from '../../common/auth/app-session';
import { RequestContextStore } from '../../common/context/request-context';
import { SalesQuotationsService } from './sales-quotations.service';

const user = { id: 'user-1', companyId: 'c-1', role: 'ADMIN', shopIds: [] } as never;

function setup(customer: { email: string | null }, status: SalesQuotationStatus = SalesQuotationStatus.DRAFT) {
  const row = {
    id: 'q-1',
    quoteNumber: 'QT-0001',
    status,
    shopId: 'shop-1',
    portalToken: null,
    customer: { id: 'cust-1', customerName: 'Ravi', ...customer },
    shop: { id: 'shop-1', shopName: 'HQ', shopNumber: 'HQ-001', companyId: 'c-1' },
    items: [],
  };
  const prisma = {
    salesQuotationHeader: {
      findUnique: jest.fn().mockResolvedValue(row),
      update: jest.fn(({ data }) => Promise.resolve({ ...row, ...data })),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: jest.fn().mockResolvedValue({ ...row, status: SalesQuotationStatus.SENT }),
    },
  };
  const subscriptions = { assertFeatureForShop: jest.fn().mockResolvedValue(undefined) };
  const whatsapp = {
    deliverableTo: jest.fn().mockResolvedValue('+919876543210'),
    queueAuto: jest.fn().mockResolvedValue(undefined),
    sendNow: jest.fn().mockResolvedValue({}),
  };
  const none = {} as never;
  const service = new SalesQuotationsService(
    prisma as never, none, none, none, subscriptions as never, none, none, none, none, none, whatsapp as never,
  );
  jest.spyOn(service, 'get').mockResolvedValue(row as never);
  const email = jest
    .spyOn(service as never as { emailQuotation: () => Promise<unknown> }, 'emailQuotation')
    .mockResolvedValue({ sent: true, to: 'ravi@example.com', attachment: null, pdfAttached: true, emailStatus: 'SENT', sentVia: 'relay' });
  return { service, prisma, whatsapp, email };
}

describe('sending a quotation to a customer without an email', () => {
  it('sends it on WhatsApp alone when the shop sends quotations there', async () => {
    const { service, whatsapp, email, prisma } = setup({ email: null });
    const result = await service.send(user, 'q-1');
    expect(email).not.toHaveBeenCalled();
    expect(prisma.salesQuotationHeader.update.mock.calls[0][0].data.status).toBe(SalesQuotationStatus.SENT);
    expect(whatsapp.queueAuto).toHaveBeenCalledWith('user-1', 'sales-quotation', 'q-1');
    expect(result).toMatchObject({ whatsappDelivery: { to: '+919876543210' } });
  });

  it('is refused when WhatsApp cannot take it either', async () => {
    const { service, whatsapp, prisma } = setup({ email: '  ' });
    whatsapp.deliverableTo.mockResolvedValue(null);
    await expect(service.send(user, 'q-1')).rejects.toThrow(/no email address/);
    expect(prisma.salesQuotationHeader.update).not.toHaveBeenCalled();
  });

  it('still emails a customer who has an address', async () => {
    const { service, whatsapp, email } = setup({ email: 'ravi@example.com' });
    const result = await service.send(user, 'q-1');
    expect(email).toHaveBeenCalled();
    expect(whatsapp.deliverableTo).not.toHaveBeenCalled();
    expect(result).toMatchObject({ emailDelivery: { to: 'ravi@example.com' } });
  });

  it('reports who it went to and how, and never repeats the recipient as the sender or the reply address', async () => {
    const { service } = setup({ email: 'ravi@example.com' });
    const result = (await service.send(user, 'q-1')) as unknown as { emailDelivery: Record<string, unknown> };
    // The page tells the person it went out from the SoftdigitIMS address when `sentVia` says so.
    expect(result.emailDelivery).toEqual({ to: 'ravi@example.com', sentVia: 'relay' });
  });

  it('sends a draft by hand from the phone app once, however many requests ask', async () => {
    const { service, whatsapp, prisma } = setup({ email: null });
    const fromPhone = () => RequestContextStore.run({ requestId: 'r1', client: MOBILE_APP_CLIENT }, () => service.send(user, 'q-1'));
    await fromPhone();
    // A second request that read the same draft finds it already taken.
    prisma.salesQuotationHeader.updateMany.mockResolvedValue({ count: 0 });
    await expect(fromPhone()).rejects.toThrow('Only draft quotations can be sent');
    expect(whatsapp.sendNow).toHaveBeenCalledTimes(1);
  });

  it('sends a revised quotation on WhatsApp too, once', async () => {
    const { service, whatsapp, email, prisma } = setup({ email: null }, SalesQuotationStatus.USER_REQUESTED);
    await service.resend(user, 'q-1');
    expect(email).not.toHaveBeenCalled();
    expect(whatsapp.sendNow).toHaveBeenCalledWith('user-1', 'sales-quotation', 'q-1');
    // A second request that read the same pricing request finds it already answered.
    prisma.salesQuotationHeader.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.resend(user, 'q-1')).rejects.toThrow('can be resent');
    expect(whatsapp.sendNow).toHaveBeenCalledTimes(1);
  });
});
