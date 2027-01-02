import { AlertType, Prisma } from '@prisma/client';
import { AlertChecksService } from './alert-checks.service';
import { memoryKey, type MailMemory } from './alert-mail';

type Alert = { id: string; alertType: AlertType; shopId: string; referenceId: string; isRead: boolean; triggeredAt: Date; resolvedAt: Date | null; title: string; message: string; severity: string };
type Low = { shop_id: string; product_id: string; product_code: string; description: string; uom: string; current_stock: string; min_stock_level: string };

const day = (date: string) => new Date(`${date}T00:00:00.000Z`);
/** Half past seven in India. */
const morning = (date: string) => new Date(`${date}T02:00:00.000Z`);
const low = (name: string, shopId = 'main', stock = '8'): Low => ({ shop_id: shopId, product_id: name, product_code: name.toUpperCase(), description: name, uom: 'BAG', current_stock: stock, min_stock_level: '10' });

/** A company with the shops "main" and "town", and the two tables that the checks write, kept in memory. */
function company() {
  const now = {
    low: [] as Low[],
    orders: [] as { id: string; poNumber: string; poDate: Date; supplier: string; shopId: string }[],
    waiting: [] as string[],
    quotes: [] as { id: string; rfqNumber: string; title: string; shopId: string; deadline: Date }[],
    invoices: [] as object[],
  };
  const alerts: Alert[] = [];
  const settings = new Map<string, unknown>();
  const tx = {
    $executeRaw: jest.fn(),
    alertEvent: {
      findMany: jest.fn(async () => alerts.filter((alert) => !alert.resolvedAt).map((alert) => ({ ...alert }))),
      updateMany: jest.fn(async ({ where, data }: { where: { id: { in: string[] } }; data: Partial<Alert> }) => alerts.filter(({ id }) => where.id.in.includes(id)).forEach((alert) => Object.assign(alert, data))),
      createManyAndReturn: jest.fn(async ({ data }: { data: Omit<Alert, 'id' | 'resolvedAt'>[] }) => {
        const made = data.map((row, index) => ({ ...row, id: `alert-${alerts.length + index}`, resolvedAt: null }));
        alerts.push(...made);
        return made;
      }),
    },
    systemSetting: {
      findUnique: jest.fn(async ({ where }: { where: { key: string } }) => (settings.has(where.key) ? { value: settings.get(where.key) } : null)),
      upsert: jest.fn(async ({ where, create }: { where: { key: string }; create: { value: unknown } }) => void settings.set(where.key, create.value)),
    },
  };
  const prisma = {
    ...tx,
    $transaction: jest.fn(async (work: (client: typeof tx) => Promise<unknown>) => work(tx)),
    $queryRaw: jest.fn(async ({ sql }: Prisma.Sql) => (sql.includes('min_stock_level') ? now.low : now.waiting.map((id) => ({ id })))),
    tenantRegionalSettings: { findUnique: jest.fn().mockResolvedValue({ timeZone: 'Asia/Kolkata' }) },
    shop: { findMany: jest.fn(async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.map((id) => ({ id, shopName: `Shop ${id}` }))) },
    rfqHeader: { findMany: jest.fn(async () => now.quotes) },
    contractHeader: { findMany: jest.fn().mockResolvedValue([]) },
    purchaseOrderHeader: { findMany: jest.fn(async () => now.orders) },
    invoiceHeader: { findMany: jest.fn(async () => now.invoices) },
  };
  const enqueue = jest.fn().mockResolvedValue(undefined);
  const email = { hasSavedSettings: jest.fn().mockResolvedValue(true), sendInternalAlert: jest.fn().mockResolvedValue({ sent: 1 }) };
  const service = new AlertChecksService(prisma as never, { enqueue } as never, email as never);
  const check = (date: string, more: { shops?: string[]; isAsked?: boolean; now?: Date } = {}) => service.checkCompany('co', more.shops ?? ['main', 'town'], { isAsked: more.isAsked, now: more.now ?? morning(date) });
  /** The titles of the emails since this was asked last. */
  const mails = () => email.sendInternalAlert.mock.calls.splice(0).map(([mail]) => mail.title);
  const open = () => alerts.filter((alert) => !alert.resolvedAt);
  return { now, alerts, settings, prisma, tx, enqueue, email, check, mails, open };
}

describe('the alert checks', () => {
  it('start quietly: the first check of a company raises everything as read, and tells nobody', async () => {
    const { now, alerts, settings, check, mails, enqueue } = company();
    now.low = Array.from({ length: 50 }, (_, i) => low(`p${i}`));
    await expect(check('2027-01-01')).resolves.toEqual({ generated: 50 });
    expect([alerts.length, alerts.every(({ isRead }) => isRead), mails(), enqueue.mock.calls.length]).toEqual([50, true, [], 0]);
    expect(Object.keys((settings.get(memoryKey('co')) as MailMemory).shops)).toEqual(['main', 'town']);
    // The next morning nothing is new.
    await expect(check('2027-01-02')).resolves.toEqual({ generated: 0 });
    expect(mails()).toEqual([]);
  });

  it('send one email for twelve new products of a shop, and the next one when something is new again', async () => {
    const { now, alerts, check, mails, email, enqueue } = company();
    await check('2027-01-01');
    now.low = [...Array.from({ length: 12 }, (_, i) => low(`p${i}`)), low('town-only', 'town')];
    await check('2027-01-02');
    expect(email.sendInternalAlert.mock.calls.map(([mail]) => [mail.shopId, mail.alertKey, mail.title, mail.dedupe.entityId])).toEqual([
      ['main', 'lowStock', 'Low stock: 12 products in Shop main', 'main:2027-01-02'],
      ['town', 'lowStock', 'Low stock: 1 product in Shop town', 'town:2027-01-02'],
    ]);
    expect(email.sendInternalAlert.mock.calls[0][0].message.split('\n')[0]).toBe('p0: 8 BAG, minimum 10');
    expect([alerts.every(({ isRead }) => !isRead), enqueue.mock.calls.length]).toEqual([true, 13]);
    mails();

    await check('2027-01-03');
    expect(mails()).toEqual([]);
    now.low.push(low('p12'));
    await check('2027-01-04');
    expect(mails()).toEqual(['Low stock: 13 products in Shop main']);
  });

  it('put what comes up after the email of a day into the next one, also by the button', async () => {
    const { now, check, mails } = company();
    await check('2027-01-01');
    now.low = [low('rice')];
    await check('2027-01-02');
    expect(mails()).toHaveLength(1);
    now.low.push(low('dal'));
    await expect(check('2027-01-02', { isAsked: true, now: new Date('2027-01-02T09:00:00.000Z') })).resolves.toEqual({ generated: 1 });
    expect(mails()).toEqual([]);
    await check('2027-01-03');
    expect(mails()).toEqual(['Low stock: 2 products in Shop main']);
  });

  it('email nobody after a check that somebody asked for in one shop: the others have never been checked', async () => {
    const { now, alerts, check, mails } = company();
    // What a person asked for comes in as new.
    now.low = [low('rice')];
    await check('2027-01-01', { shops: ['main'], isAsked: true });
    expect(alerts.map(({ isRead }) => isRead)).toEqual([false]);
    now.low = [low('rice'), low('dal', 'town')];
    await check('2027-01-02');
    expect(mails()).toEqual([]);
    expect(alerts.find(({ shopId }) => shopId === 'town')?.isRead).toBe(true);
  });

  it('email only workspaces that have saved their settings, and try again when nobody got it', async () => {
    const { now, check, mails, email } = company();
    await check('2027-01-01');
    now.low = [low('rice')];
    email.hasSavedSettings.mockResolvedValue(false);
    await check('2027-01-02');
    expect(mails()).toEqual([]);

    email.hasSavedSettings.mockResolvedValue(true);
    email.sendInternalAlert.mockResolvedValueOnce({ sent: 0 });
    await check('2027-01-03');
    expect(mails()).toHaveLength(1);
    email.sendInternalAlert.mockRejectedValueOnce(new Error('no answer'));
    await check('2027-01-04');
    expect(mails()).toHaveLength(1);
    await check('2027-01-05');
    expect(mails()).toEqual(['Low stock: 1 product in Shop main']);
    await check('2027-01-06');
    expect(mails()).toEqual([]);
  });

  it('close an alert when its reason is gone, and raise it anew when it comes back', async () => {
    const { now, alerts, open, check } = company();
    await check('2027-01-01');
    now.low = [low('rice')];
    now.quotes = [{ id: 'rfq', rfqNumber: 'RFQ-1', title: 'Rice', shopId: 'main', deadline: day('2027-01-03') }];
    await check('2027-01-02');
    expect(open().map(({ alertType }) => alertType).sort()).toEqual(['LOW_STOCK', 'RFQ_DEADLINE']);
    now.low = [];
    now.quotes = [];
    await check('2027-01-03');
    expect(open()).toEqual([]);
    expect(alerts.every(({ isRead, resolvedAt }) => isRead && resolvedAt)).toBe(true);
    now.low = [low('rice')];
    await expect(check('2027-01-04')).resolves.toEqual({ generated: 1 });
  });

  it('call an order late only while goods are still to come', async () => {
    const { now, prisma, open, check } = company();
    now.orders = [
      { id: 'late', poNumber: 'PO-0031', poDate: day('2026-12-15'), supplier: 'Sri Traders', shopId: 'main' },
      { id: 'received', poNumber: 'PO-0030', poDate: day('2026-12-01'), supplier: 'Kumar', shopId: 'main' },
    ];
    now.waiting = ['late', 'of-this-week'];
    await check('2026-12-31');
    expect(open().map(({ title, message }) => [title, message])).toEqual([['PO overdue: PO-0031', 'PO-0031 from Sri Traders has waited 16 days for its goods.']]);
    expect((prisma.purchaseOrderHeader.findMany.mock.calls as unknown as [{ where: object }][])[0][0].where).toMatchObject({ status: 'CONFIRMED', poDate: { lt: day('2026-12-17') } });
    now.waiting = [];
    await check('2027-01-01');
    expect(open()).toEqual([]);
  });

  it('send overdue invoices in one email, when one fell due since the last', async () => {
    const { now, check, mails, email } = company();
    const invoice = (invoiceNumber: string, dueDate: string, paidValue = 0) => ({
      invoiceNumber, dueDate: day(dueDate), createdAt: day('2026-12-01'), currency: 'INR', totalValue: new Prisma.Decimal(1200), paidValue: new Prisma.Decimal(paidValue), creditedValue: new Prisma.Decimal(0), customer: { customerName: 'Ravi' },
    });
    now.invoices = [invoice('INV-1', '2026-12-20')];
    await check('2027-01-01', { shops: ['main'] });
    await check('2027-01-02', { shops: ['main'] });
    expect(mails()).toEqual([]);
    // It was due on the day of the last check, so it is late since. A paid one is not.
    now.invoices = [invoice('INV-3', '2027-01-02', 1200), invoice('INV-2', '2027-01-01'), invoice('INV-1', '2026-12-20')];
    await check('2027-01-03', { shops: ['main'] });
    expect(email.sendInternalAlert.mock.calls[0][0]).toMatchObject({ alertKey: 'invoiceOverdue', title: 'Overdue invoices: 2 in Shop main', message: 'INV-2, Ravi: INR 1200.00 open, due 1 Jan 2027\nINV-1, Ravi: INR 1200.00 open, due 20 Dec 2026' });
    mails();
    await check('2027-01-04', { shops: ['main'] });
    expect(mails()).toEqual([]);
  });

  it('delete only alerts that are read and over', async () => {
    const deleteMany = jest.fn().mockResolvedValue({ count: 3 });
    const service = new AlertChecksService({ alertEvent: { deleteMany } } as never, {} as never, {} as never);
    await expect(service.deleteOld('co')).resolves.toMatchObject({ deleted: 3 });
    expect(deleteMany).toHaveBeenCalledWith({ where: { shop: { companyId: 'co' }, isRead: true, resolvedAt: { not: null }, triggeredAt: { lt: expect.any(Date) } } });
  });
});
