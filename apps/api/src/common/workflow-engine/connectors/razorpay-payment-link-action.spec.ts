import { Prisma } from '@prisma/client';
import type { RazorpayAccess } from '@/common/integrations/razorpay/razorpay-api';
import { RAZORPAY_PAYMENT_LINK } from '@/common/integrations/razorpay/razorpay-payment-links';
import type { PrismaService } from '@/prisma/prisma.service';
import { policyFor, runConnector } from './connector-test-kit';
import { RazorpayPaymentLinkSyncAction } from './razorpay-payment-link-action';

const COMPANY = '00000000-0000-4000-8000-000000000001';
const CONNECTION = '00000000-0000-4000-8000-0000000000aa';
const INVOICE = '00000000-0000-4000-8000-0000000000f1';
const SYNC = '00000000-0000-4000-8000-0000000000e1';
const NOW = new Date('2026-11-17T10:00:00Z');

type Row = { id: string; entity: string; localId: string; externalId: string; detail: Record<string, unknown> };
type Link = { id: string; reference_id: string; status: string; amount: number; amount_paid: number; short_url: string };

/** A fake Razorpay account (payment links, references unique) and a fake database (the invoice, its link row, the sync). */
function setup(
  opts: {
    status?: string;
    total?: number;
    paid?: number;
    credited?: number;
    currency?: string;
    options?: Record<string, unknown> | null;
    rows?: Omit<Row, 'id'>[];
    links?: Link[];
    /** What Razorpay answers every call with, instead of serving it. */
    fail?: number;
  } = {},
) {
  const rows: Row[] = (opts.rows ?? []).map((r, i) => ({ id: `row-${i}`, ...r }));
  const links: Link[] = [...(opts.links ?? [])];
  const requests: { method: string; path: string; query: Record<string, string>; body: Record<string, unknown> | null; auth: string }[] = [];
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  const refused = (description: string) => json(400, { error: { code: 'BAD_REQUEST_ERROR', description } });
  const fetch = jest.fn(async (url: unknown, init?: unknown) => {
    const u = new URL(String(url));
    const { method, body, headers } = init as { method: string; body?: string; headers: Record<string, string> };
    const path = u.pathname.replace('/v1', '');
    const sent = body ? (JSON.parse(body) as Record<string, unknown>) : null;
    requests.push({ method, path, query: Object.fromEntries(u.searchParams), body: sent, auth: headers.Authorization });
    if (opts.fail) return json(opts.fail, { error: { code: 'SERVER_ERROR', description: 'Something went wrong' } });
    if (path === '/payment_links' && method === 'POST') {
      if (links.some((l) => l.reference_id === sent!.reference_id)) return refused('Payment Link with the given reference_id already exists');
      const link = { id: `plink_${links.length + 1}`, reference_id: String(sent!.reference_id), status: 'created', amount: Number(sent!.amount), amount_paid: 0, short_url: `https://rzp.io/i/L${links.length + 1}` };
      links.push(link);
      return json(200, link);
    }
    if (path === '/payment_links' && method === 'GET') return json(200, { payment_links: links.filter((l) => l.reference_id === u.searchParams.get('reference_id')) });
    const cancel = /^\/payment_links\/(plink_\w+)\/cancel$/.exec(path);
    if (cancel) {
      const link = links.find((l) => l.id === cancel[1])!;
      if (link.status !== 'created' && link.status !== 'partially_paid') return refused(`Payment Link cannot be cancelled in ${link.status} status`);
      link.status = 'cancelled';
      return json(200, link);
    }
    const one = /^\/payment_links\/(plink_\w+)$/.exec(path);
    if (one) return json(200, links.find((l) => l.id === one[1]));
    return json(404, { error: { code: 'BAD_REQUEST_ERROR', description: 'The requested URL was not found on the server.' } });
  });
  const where = (w: { connectionId_entity_localId: { entity: string; localId: string } }) =>
    rows.find((r) => r.entity === w.connectionId_entity_localId.entity && r.localId === w.connectionId_entity_localId.localId) ?? null;
  const prisma = {
    invoiceHeader: {
      findFirst: jest.fn(async () => ({
        id: INVOICE,
        invoiceNumber: 'INV-0042',
        status: opts.status ?? 'ISSUED',
        currency: opts.currency ?? 'INR',
        totalValue: new Prisma.Decimal(opts.total ?? 118),
        paidValue: new Prisma.Decimal(opts.paid ?? 0),
        creditedValue: new Prisma.Decimal(opts.credited ?? 0),
        customer: { customerName: 'Asha Rao', email: 'asha@example.com', phone: '+91 98765 43210' },
      })),
    },
    integrationLink: {
      findUnique: jest.fn(async ({ where: w }: { where: { connectionId_entity_localId: { entity: string; localId: string } } }) => where(w)),
      create: jest.fn(async ({ data }: { data: Omit<Row, 'id'> }) => {
        if (rows.some((r) => r.entity === data.entity && r.localId === data.localId)) {
          throw new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: 'test' });
        }
        const row = { ...data, id: `row-${rows.length}` };
        rows.push(row);
        return row;
      }),
      update: jest.fn(async ({ where: w, data }: { where: { id: string }; data: Partial<Row> }) => Object.assign(rows.find((r) => r.id === w.id)!, data)),
      updateMany: jest.fn(async ({ where: w, data }: { where: { entity: string; localId: string }; data: Partial<Row> }) => {
        const row = rows.find((r) => r.entity === w.entity && r.localId === w.localId);
        if (row) Object.assign(row, data);
        return { count: row ? 1 : 0 };
      }),
    },
    integrationSync: { findFirst: jest.fn(async () => (opts.options === null ? null : { options: opts.options ?? {} })) },
  };
  const access: RazorpayAccess = { credentials: async () => ({ keyId: 'rzp_test_AbCdEf123456', keySecret: 'S3cretKey' }) };
  const action = new RazorpayPaymentLinkSyncAction(
    {
      prisma: prisma as unknown as PrismaService,
      connections: async (name) => (name === 'rzp' ? { id: CONNECTION, kind: 'RAZORPAY', baseUrl: 'https://api.razorpay.com', headers: {}, razorpay: access } : null),
      policy: policyFor('api.razorpay.com'),
      http: () => ({ resolve: async () => [{ address: '93.184.216.34', family: 4 }], fetch: fetch as never }),
    },
    () => NOW,
  );
  const run = (connection = 'rzp') => runConnector(action, { connection }, { companyId: COMPANY, invoiceId: INVOICE, syncId: SYNC });
  const linkRow = () => rows.find((r) => r.entity === RAZORPAY_PAYMENT_LINK) ?? null;
  return { run, requests, rows, links, linkRow };
}

const openRow = (detail: Record<string, unknown>, externalId = 'plink_1') => ({ entity: RAZORPAY_PAYMENT_LINK, localId: INVOICE, externalId, detail });
const link = (over: Partial<Link> = {}): Link => ({ id: 'plink_1', reference_id: INVOICE, status: 'created', amount: 11800, amount_paid: 0, short_url: 'https://rzp.io/i/L1', ...over });

describe('RazorpayPaymentLinkSyncAction', () => {
  it("makes one link for an issued invoice's balance, in paise, under the invoice's id, telling nobody, and keeps it", async () => {
    const t = setup();
    expect(await t.run()).toEqual({ performed: true, detail: 'razorpay: INV-0042: made payment link https://rzp.io/i/L1 for ₹118.00' });
    expect(t.requests).toHaveLength(1);
    const made = t.requests[0];
    expect(made).toMatchObject({ method: 'POST', path: '/payment_links' });
    expect(made.auth).toBe(`Basic ${Buffer.from('rzp_test_AbCdEf123456:S3cretKey').toString('base64')}`);
    expect(made.body).toEqual({
      amount: 11800,
      currency: 'INR',
      accept_partial: false,
      reference_id: INVOICE,
      description: 'Invoice INV-0042',
      // Without notify options only the name goes: no email or phone number is shared.
      customer: { name: 'Asha Rao' },
      notify: { sms: false, email: false },
      reminder_enable: false,
      notes: { invoice_id: INVOICE, invoice_number: 'INV-0042' },
    });
    expect(t.linkRow()).toMatchObject({ externalId: 'plink_1', detail: { referenceId: INVOICE, generation: 1, amount: 11800, status: 'created', shortUrl: 'https://rzp.io/i/L1' } });
  });

  it('asks only for what is still owed: credit notes applied to the invoice are not charged', async () => {
    const t = setup({ paid: 18, credited: 50 });
    expect((await t.run()).detail).toBe('razorpay: INV-0042: made payment link https://rzp.io/i/L1 for ₹50.00');
    expect(t.requests[0].body).toMatchObject({ amount: 5000 });
    const settled = setup({ paid: 68, credited: 50 });
    expect((await settled.run()).detail).toBe('razorpay: INV-0042: paid; no link');
  });

  it('sends the contact details only for the channels the sync notifies by, and sets the expiry', async () => {
    const t = setup({ options: { notifySms: true, notifyEmail: true, expireDays: 7 } });
    await t.run();
    expect(t.requests[0].body).toMatchObject({
      customer: { name: 'Asha Rao', email: 'asha@example.com', contact: '+919876543210' },
      notify: { sms: true, email: true },
      reminder_enable: true,
      expire_by: Math.floor(NOW.getTime() / 1000) + 7 * 86_400,
    });
    const smsOnly = setup({ options: { notifySms: true } });
    await smsOnly.run();
    expect(smsOnly.requests[0].body).toMatchObject({ customer: { name: 'Asha Rao', contact: '+919876543210' }, notify: { sms: true, email: false } });
    expect((smsOnly.requests[0].body!.customer as Record<string, unknown>).email).toBeUndefined();
  });

  it('finds the link an earlier attempt made when Razorpay refuses the same reference, so there is never a second', async () => {
    const t = setup({ links: [link()] });
    expect(await t.run()).toEqual({ performed: true, detail: 'razorpay: INV-0042: found payment link https://rzp.io/i/L1 for ₹118.00' });
    expect(t.links).toHaveLength(1);
    expect(t.linkRow()).toMatchObject({ externalId: 'plink_1' });
  });

  it('leaves an open link alone while the balance is the same, without calling Razorpay', async () => {
    const t = setup({ rows: [openRow({ referenceId: INVOICE, generation: 1, amount: 11800, status: 'created', shortUrl: 'https://rzp.io/i/L1' })] });
    expect(await t.run()).toEqual({ performed: true, detail: 'razorpay: INV-0042: link https://rzp.io/i/L1 is open for ₹118.00' });
    expect(t.requests).toHaveLength(0);
  });

  it('cancels the open link once the invoice is paid in full here, or voided', async () => {
    for (const over of [{ paid: 118 }, { status: 'VOID' }]) {
      const t = setup({ ...over, links: [link()], rows: [openRow({ referenceId: INVOICE, generation: 1, amount: 11800, status: 'created', shortUrl: 'https://rzp.io/i/L1' })] });
      const res = await t.run();
      expect(res.performed).toBe(true);
      expect(res.detail).toContain('cancelled link https://rzp.io/i/L1');
      expect(t.requests.map((r) => `${r.method} ${r.path}`)).toEqual(['POST /payment_links/plink_1/cancel']);
      expect(t.linkRow()!.detail).toMatchObject({ status: 'cancelled' });
    }
  });

  it('replaces the link for a new balance under the next reference after a part payment', async () => {
    const t = setup({ paid: 18, links: [link()], rows: [openRow({ referenceId: INVOICE, generation: 1, amount: 11800, status: 'created', shortUrl: 'https://rzp.io/i/L1' })] });
    expect(await t.run()).toEqual({ performed: true, detail: 'razorpay: INV-0042: replaced its link with https://rzp.io/i/L2 for ₹100.00' });
    expect(t.requests.map((r) => `${r.method} ${r.path}`)).toEqual(['POST /payment_links/plink_1/cancel', 'POST /payment_links']);
    expect(t.requests[1].body).toMatchObject({ amount: 10000, reference_id: `${INVOICE}.2` });
    expect(t.linkRow()).toMatchObject({ externalId: 'plink_2', detail: { generation: 2, amount: 10000, status: 'created' } });
  });

  it('never replaces a link Razorpay says was paid meanwhile, so the customer is not asked to pay twice', async () => {
    const t = setup({
      paid: 18,
      links: [link({ status: 'paid', amount_paid: 11800 })],
      rows: [openRow({ referenceId: INVOICE, generation: 1, amount: 11800, status: 'created', shortUrl: 'https://rzp.io/i/L1' })],
    });
    const res = await t.run();
    expect(res).toEqual({ performed: true, detail: 'razorpay: INV-0042: link https://rzp.io/i/L1 is paid in Razorpay; not replaced, the payment comes in with the payment import' });
    expect(t.requests.some((r) => r.method === 'POST' && r.path === '/payment_links')).toBe(false);
    expect(t.linkRow()!.detail).toMatchObject({ status: 'paid' });
  });

  it('makes a new link when the last one expired with the balance still due, without cancelling', async () => {
    const t = setup({ links: [link({ status: 'expired' })], rows: [openRow({ referenceId: INVOICE, generation: 1, amount: 11800, status: 'expired', shortUrl: 'https://rzp.io/i/L1' })] });
    expect((await t.run()).detail).toBe('razorpay: INV-0042: replaced its link with https://rzp.io/i/L2 for ₹118.00');
    expect(t.requests.map((r) => `${r.method} ${r.path}`)).toEqual(['POST /payment_links']);
  });

  it('respects a link cancelled in Razorpay: no new one is made', async () => {
    const t = setup({ rows: [openRow({ referenceId: INVOICE, generation: 1, amount: 11800, status: 'cancelled', shortUrl: 'https://rzp.io/i/L1' })], paid: 18 });
    expect((await t.run()).detail).toBe('razorpay: INV-0042: its link is cancelled; no new link');
    expect(t.requests).toHaveLength(0);
  });

  it.each([
    ['a draft', { status: 'DRAFT' }, 'a draft; no link'],
    ['paid before any link', { paid: 118 }, 'paid; no link'],
    ['void before any link', { status: 'VOID' }, 'void; no link'],
    ['in another currency', { currency: 'USD' }, 'in USD; Razorpay links are made in INR only; no link'],
    ['under ₹1 due', { total: 118, paid: 117.5 }, "₹0.50 due, under Razorpay's ₹1; no link"],
  ])('makes no link for an invoice %s', async (_name, over, detail) => {
    const t = setup(over);
    expect(await t.run()).toEqual({ performed: true, detail: `razorpay: INV-0042: ${detail}` });
    expect(t.requests).toHaveLength(0);
  });

  it('retries what Razorpay may answer later and stops on what needs a person', async () => {
    const down = await setup({ fail: 503 }).run();
    expect(down).toMatchObject({ performed: false, retryable: true });
    const refused = await setup({ fail: 401 }).run();
    expect(refused).toMatchObject({ performed: false, retryable: false });
    expect(refused.detail).toContain('refused the API key');
    expect(refused.detail).not.toContain('S3cretKey');
  });

  it('runs only on a Razorpay connection of the company', async () => {
    expect(await setup().run('other')).toEqual({ performed: false, detail: 'razorpay: no connection named other', retryable: false });
  });
});
