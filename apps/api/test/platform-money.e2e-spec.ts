import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PLATFORM_STEP_UP_HEADER } from '../src/common/auth/platform-step-up';
import { MailService } from '../src/common/mail/mail.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { SubscriptionInvoiceService } from '../src/modules/subscription-lifecycle/subscription-invoice.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, uniqueCode } from './helpers/e2e-http';
import { authedWithStepUp, platformStepUpPass } from './helpers/platform-step-up';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@retailims.com';
const DAY = 86_400_000;
const reason = 'Customer asked to stop after a billing mistake';

/**
 * PR 4 (money fixes, release 13): admin step-up before money and account changes; recording refunds (never moving
 * money); credit notes off until the CA approves, never more than was paid; ending or shortening a paid period through
 * a preview; the monthly invoice register; Enterprise terms history and notice; invoices restrict company deletion.
 */
describe('Platform money fixes (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let invoices: SubscriptionInvoiceService;
  let creditNotesOn = false;
  const mails: { to: string; subject: string; text: string }[] = [];
  const queued: { to: string; subject: string }[] = [];
  const previousAllowlist = process.env.PLATFORM_ADMIN_EMAILS;
  /** Workspaces this suite made paid: their payments, refunds and credit notes are removed afterwards, so month totals
   *  that other suites compare (platform-revenue) do not depend on the order the suites run in. */
  const touched: string[] = [];
  jest.setTimeout(180_000);
  const sys = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.PLATFORM_ADMIN_EMAILS = ADMIN_EMAIL;
    process.env.MFA_REQUIRED_ROLES = '';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    invoices = app.get(SubscriptionInvoiceService);
    const config = app.get(ConfigService);
    const get = config.get.bind(config);
    jest.spyOn(config, 'get').mockImplementation(((key: string, ...rest: unknown[]) => {
      if (key === 'PLATFORM_ADMIN_MFA_REQUIRED') return 'false';
      if (key === 'PLATFORM_CREDIT_NOTES_ENABLED') return creditNotesOn ? 'true' : undefined;
      return (get as (k: string, ...r: unknown[]) => unknown)(key, ...rest);
    }) as typeof config.get);
    const mail = app.get(MailService);
    jest.spyOn(mail, 'isConfigured').mockReturnValue(true);
    jest.spyOn(mail, 'sendPlatformMail').mockImplementation(async (args) => {
      mails.push({ to: args.to, subject: args.subject, text: args.text ?? '' });
      return {} as never;
    });
    jest.spyOn(mail, 'sendPlatformMailLater').mockImplementation(async (args) => {
      queued.push({ to: args.to, subject: args.subject });
      return {} as never;
    });
  });

  afterAll(async () => {
    process.env.PLATFORM_ADMIN_EMAILS = previousAllowlist;
    if (prisma && touched.length) {
      await sys(async () => {
        await prisma.subscriptionInvoice.deleteMany({ where: { companyId: { in: touched }, documentType: 'CREDIT_NOTE' } });
        await prisma.subscriptionInvoice.deleteMany({ where: { companyId: { in: touched } } });
        await prisma.subscriptionPayment.deleteMany({ where: { companyId: { in: touched } } });
      });
    }
    jest.restoreAllMocks();
    if (app) await app.close();
  });

  /** A paid PRO workspace with one applied payment (GST 18%, inside the seller's state) and its invoice. */
  async function paidTenant(method: 'razorpay' | 'offline' = 'offline') {
    const ctx = await seedWorkflowMasterData(app);
    touched.push(ctx.companyId);
    const now = Date.now();
    const periodStartsAt = new Date(now - 10 * DAY);
    const periodEndsAt = new Date(now + 20 * DAY);
    await sys(() =>
      prisma.company.update({
        where: { id: ctx.companyId },
        data: { subscriptionPlan: SubscriptionPlan.PRO, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: 'MONTHLY', subscriptionEndsAt: periodEndsAt, complimentary: false },
      }),
    );
    const payment = await sys(() =>
      prisma.subscriptionPayment.create({
        data: {
          companyId: ctx.companyId, plan: 'PRO', billingCycle: 'MONTHLY', amountPaise: 354_000, netPaise: 300_000, taxPaise: 54_000, gstPercent: 18,
          razorpayOrderId: `order_e2e_${randomUUID()}`, razorpayPaymentId: method === 'razorpay' ? `pay_e2e_${randomUUID().slice(0, 12)}` : null,
          status: 'paid', method, consumedAt: periodStartsAt, periodStartsAt, periodEndsAt,
          statusHistory: [{ status: 'paid', at: periodStartsAt.toISOString(), source: method === 'razorpay' ? 'razorpay-webhook' : 'offline' }],
        },
      }),
    );
    const invoice = await sys(() =>
      invoices.createInvoice({
        companyId: ctx.companyId, plan: 'PRO', billingCycle: 'MONTHLY', amountPaise: 300_000, taxPaise: 54_000, gstPercent: 18, paymentId: payment.id,
        billingAddress: { companyName: 'E2E Money', stateCode: '33' }, periodStartsAt, periodEndsAt,
      }),
    );
    return { ctx, payment, invoice, periodEndsAt };
  }

  const adminToken = async () => (await login(app)).accessToken;

  it('needs a fresh step-up for money and account changes, by emailed code, tied to the sign-in', async () => {
    if (!E2E_DB_ENABLED) return;
    const { ctx, payment } = await paidTenant();
    const token = await adminToken();
    const api = authed(app, token);
    const url = `/api/v1/platform/tenants/${ctx.companyId}/billing/payments/${payment.id}/refunds`;
    const body = { amountPaise: 1000, reference: 'UTR-E2E-1', refundedOn: new Date().toISOString().slice(0, 10), reason, requestId: randomUUID() };

    const refused = await api.post(url).send(body);
    expect(refused.status).toBe(403);
    expect(refused.body.error.code).toBe('PLATFORM_STEP_UP_REQUIRED');
    // A tenant owner is refused before step-up is even considered.
    expect((await authed(app, ctx.token).post('/api/v1/platform/step-up/email-code')).status).toBe(403);

    expect((await api.get('/api/v1/platform/step-up').expect(200)).body.data).toMatchObject({ passMinutes: 5 });
    const started = (await api.post('/api/v1/platform/step-up/email-code').expect(200)).body.data as { ticket: string };
    const code = /is (\d{6})\./.exec(mails.filter((m) => m.subject.includes('Control Center confirmation')).at(-1)!.text)![1];
    // Another sign-in of the same admin cannot use the code. (Two sign-ins in the same second carry identical tokens.)
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    const other = await adminToken();
    expect(other).not.toBe(token);
    expect((await authed(app, other).post('/api/v1/platform/step-up/verify').send({ code, ticket: started.ticket })).status).toBe(400);
    const pass = (await api.post('/api/v1/platform/step-up/verify').send({ code, ticket: started.ticket }).expect(200)).body.data as { token: string };
    // Works once.
    expect((await api.post('/api/v1/platform/step-up/verify').send({ code, ticket: started.ticket })).status).toBe(400);

    // The pass works for this sign-in, and not for another.
    expect((await authed(app, other).post(url).set(PLATFORM_STEP_UP_HEADER, pass.token).send({ ...body, requestId: randomUUID() })).status).toBe(403);
    const ok = await api.post(url).set(PLATFORM_STEP_UP_HEADER, pass.token).send(body);
    expect(ok.status).toBe(200);
    expect(ok.body.data).toMatchObject({ refundedPaise: 1000, status: 'partially_refunded', replayed: false });

    // Suspending and resetting two-step need it too; previews do not.
    expect((await api.post(`/api/v1/platform/tenants/${ctx.companyId}/suspend`).send({ reason, requestId: randomUUID(), confirmCode: 'X' })).body.error.code).toBe('PLATFORM_STEP_UP_REQUIRED');
    expect((await api.post(`/api/v1/platform/users/${randomUUID()}/mfa/reset`).send({ reason, requestId: randomUUID(), confirmEmail: 'x@example.com' })).body.error.code).toBe('PLATFORM_STEP_UP_REQUIRED');
    expect((await api.put(`/api/v1/platform/tenants/${ctx.companyId}/features/new-pricing`).send({ enabled: true, reason, requestId: randomUUID() })).body.error.code).toBe('PLATFORM_STEP_UP_REQUIRED');
    expect((await api.post(`/api/v1/platform/tenants/${ctx.companyId}/lifecycle/preview`).send({ action: 'suspend' })).status).toBe(200);
  });

  it('previews a refund with the GST split, records it once, never more than was paid, and never twice for one Razorpay refund', async () => {
    if (!E2E_DB_ENABLED) return;
    const { ctx, payment } = await paidTenant('razorpay');
    const api = authedWithStepUp(app, await adminToken());
    const base = `/api/v1/platform/tenants/${ctx.companyId}/billing/payments/${payment.id}`;

    const preview = (await api.post(`${base}/refund-preview`).send({ amountPaise: 177_000 }).expect(200)).body.data;
    expect(preview.breakdown).toMatchObject({ amountPaise: 177_000, netPaise: 150_000, taxPaise: 27_000 });
    expect(preview.breakdown.cgstPaise + preview.breakdown.sgstPaise + preview.breakdown.igstPaise).toBe(27_000);
    expect(preview).toMatchObject({ refundablePaise: 354_000, creditablePaise: 354_000, problems: [] });
    expect(preview.creditNote).toMatchObject({ enabled: false, possible: true });

    const today = new Date().toISOString().slice(0, 10);
    // A card/UPI payment needs the Razorpay refund id.
    expect((await api.post(`${base}/refunds`).send({ amountPaise: 177_000, reference: 'UTR-1', refundedOn: today, reason, requestId: randomUUID() })).body.error.code).toBe('REFUND_ID_REQUIRED');
    const refundId = `rfnd_${randomUUID().replace(/-/g, '').slice(0, 14)}`;
    const requestId = randomUUID();
    const first = await api.post(`${base}/refunds`).send({ amountPaise: 177_000, reference: refundId, refundedOn: today, reason, requestId });
    expect(first.status).toBe(200);
    // The same dialog sent again: replayed, not counted twice.
    const again = await api.post(`${base}/refunds`).send({ amountPaise: 177_000, reference: refundId, refundedOn: today, reason, requestId });
    expect(again.body.data).toMatchObject({ replayed: true, refundedPaise: 177_000 });
    // The same Razorpay refund in a new dialog: refused (the webhook shares this claim).
    expect((await api.post(`${base}/refunds`).send({ amountPaise: 1000, reference: refundId, refundedOn: today, reason, requestId: randomUUID() })).body.error.code).toBe('REFUND_ALREADY_RECORDED');
    // More than is left: refused.
    expect((await api.post(`${base}/refunds`).send({ amountPaise: 177_001, reference: `rfnd_${randomUUID().replace(/-/g, '').slice(0, 14)}`, refundedOn: today, reason, requestId: randomUUID() })).body.error.code).toBe('REFUND_TOO_LARGE');

    const stored = await sys(() => prisma.subscriptionPayment.findUniqueOrThrow({ where: { id: payment.id } }));
    expect(stored.refundedPaise).toBe(177_000);
    expect(stored.status).toBe('paid');
    expect(JSON.stringify(stored.statusHistory)).toContain('control-center');
    const claimed = await sys(() => prisma.idempotencyKey.findUnique({ where: { key: `razorpay:refund.processed:${refundId}` } }));
    expect(claimed).not.toBeNull();

    // The billing page shows refunds, how it was paid and the status history.
    const billing = (await api.get(`/api/v1/platform/tenants/${ctx.companyId}/billing`).expect(200)).body.data;
    const shown = billing.payments.find((p: { id: string }) => p.id === payment.id);
    expect(shown).toMatchObject({ method: 'razorpay', refundedPaise: 177_000 });
    expect(shown.statusHistory.map((h: { status: string }) => h.status)).toEqual(['paid', 'partially_refunded']);
    expect(billing.creditNotesEnabled).toBe(false);
  });

  it('keeps credit notes off until the CA approves, then never credits more than was paid', async () => {
    if (!E2E_DB_ENABLED) return;
    const { ctx, payment, invoice } = await paidTenant();
    const api = authedWithStepUp(app, await adminToken());
    const url = `/api/v1/platform/tenants/${ctx.companyId}/billing/payments/${payment.id}/credit-notes`;

    creditNotesOn = false;
    const off = await api.post(url).send({ amountPaise: 100_000, reason, requestId: randomUUID() });
    expect(off.status).toBe(409);
    expect(off.body.error.code).toBe('CREDIT_NOTES_OFF');

    creditNotesOn = true;
    try {
      const note = await api.post(url).send({ amountPaise: 177_000, reason: 'Half the month was not usable', requestId: randomUUID() });
      expect(note.status).toBe(200);
      expect(note.body.data).toMatchObject({ totalPaise: 177_000, taxPaise: 27_000, creditedPaise: 177_000 });
      const stored = await sys(() => prisma.subscriptionInvoice.findUniqueOrThrow({ where: { id: note.body.data.creditNoteId } }));
      expect(stored).toMatchObject({ documentType: 'CREDIT_NOTE', relatedInvoiceId: invoice.id, reason: 'Half the month was not usable', amountPaise: 150_000 });
      expect(stored.cgstPaise + stored.sgstPaise + stored.igstPaise).toBe(27_000);
      // 177,000 already credited of 354,000 paid: 177,001 more is refused.
      expect((await api.post(url).send({ amountPaise: 177_001, reason, requestId: randomUUID() })).body.error.code).toBe('CREDIT_TOO_LARGE');
      expect((await api.post(url).send({ amountPaise: 177_000, reason, requestId: randomUUID() })).status).toBe(200);
      expect((await api.post(url).send({ amountPaise: 1, reason, requestId: randomUUID() })).body.error.code).toBe('CREDIT_TOO_LARGE');
    } finally {
      creditNotesOn = false;
    }
  });

  it('credits a payment that is refunded in full, and refuses one that was never paid', async () => {
    if (!E2E_DB_ENABLED) return;
    const { ctx, payment, invoice } = await paidTenant();
    const api = authedWithStepUp(app, await adminToken());
    const base = `/api/v1/platform/tenants/${ctx.companyId}/billing/payments/${payment.id}`;
    const setStatus = (status: string) => sys(() => prisma.subscriptionPayment.update({ where: { id: payment.id }, data: { status, refundedPaise: 354_000, refundedAt: new Date() } }));
    await setStatus('refunded');
    expect((await api.post(`${base}/credit-notes`).send({ amountPaise: 354_000, reason, requestId: randomUUID() })).body.error.code).toBe('CREDIT_NOTES_OFF');

    creditNotesOn = true;
    try {
      const preview = (await api.post(`${base}/refund-preview`).send({ amountPaise: 354_000 }).expect(200)).body.data;
      expect(preview).toMatchObject({ refundablePaise: 0, creditablePaise: 354_000, creditNote: { possible: true, why: null } });
      await setStatus('failed');
      expect((await api.post(`${base}/credit-notes`).send({ amountPaise: 354_000, reason, requestId: randomUUID() })).body.error.code).toBe('PAYMENT_NOT_PAID');
      await setStatus('refunded');
      const note = await api.post(`${base}/credit-notes`).send({ amountPaise: 354_000, reason, requestId: randomUUID() });
      expect(note.status).toBe(200);
      expect(note.body.data).toMatchObject({ totalPaise: 354_000, taxPaise: 54_000, creditedPaise: 354_000 });
      expect(await sys(() => prisma.subscriptionInvoice.findUniqueOrThrow({ where: { id: note.body.data.creditNoteId } }))).toMatchObject({ documentType: 'CREDIT_NOTE', relatedInvoiceId: invoice.id });
    } finally {
      creditNotesOn = false;
    }
  });

  it('ends or shortens a paid period through a preview, and tells the workspace', async () => {
    if (!E2E_DB_ENABLED) return;
    const { ctx, payment, periodEndsAt } = await paidTenant();
    const api = authedWithStepUp(app, await adminToken());
    const base = `/api/v1/platform/tenants/${ctx.companyId}/billing/period`;
    const shorter = new Date(Date.now() + 5 * DAY);

    const preview = (await api.post(`${base}/preview`).send({ endsAt: shorter.toISOString() }).expect(200)).body.data;
    expect(preview.blocked).toBeNull();
    expect(preview.change).toMatchObject({ endedNow: false, daysRemoved: 15, statusAfter: 'ACTIVE' });
    expect(preview.runningPayment.id).toBe(payment.id);
    // 15 of 30 days unused, of INR 3,000 before GST.
    expect(preview.unusedNetPaise).toBeGreaterThan(149_000);
    expect(preview.unusedNetPaise).toBeLessThan(151_000);
    expect((await api.post(`${base}/preview`).send({ endsAt: new Date(periodEndsAt.getTime() + DAY).toISOString() }).expect(200)).body.data.blocked.code).toBe('PERIOD_NOT_SHORTER');

    // Changed since the preview: refused.
    expect((await api.post(base).send({ endsAt: shorter.toISOString(), expectedEndsAt: new Date(periodEndsAt.getTime() - 1000).toISOString(), reason, requestId: randomUUID() })).body.error.code).toBe('PERIOD_CHANGED_SINCE_PREVIEW');
    queued.length = 0;
    const done = await api.post(base).send({ endsAt: shorter.toISOString(), expectedEndsAt: periodEndsAt.toISOString(), reason, requestId: randomUUID() });
    expect(done.status).toBe(200);
    expect(done.body.data).toMatchObject({ endedNow: false, daysRemoved: 15, paymentId: payment.id });
    const company = await sys(() => prisma.company.findUniqueOrThrow({ where: { id: ctx.companyId } }));
    expect(company.subscriptionEndsAt?.getTime()).toBe(shorter.getTime());
    expect((await sys(() => prisma.subscriptionPayment.findUniqueOrThrow({ where: { id: payment.id } }))).periodEndsAt?.getTime()).toBe(shorter.getTime());
    expect(queued.some((q) => q.subject.includes('paid period now ends sooner'))).toBe(true);

    // Ending now: the workspace's plan lapses.
    const ended = await api.post(base).send({ endsAt: new Date(Date.now() - DAY).toISOString(), expectedEndsAt: shorter.toISOString(), reason, requestId: randomUUID() });
    expect(ended.status).toBe(200);
    expect(ended.body.data.endedNow).toBe(true);
    expect((await sys(() => prisma.company.findUniqueOrThrow({ where: { id: ctx.companyId } }))).subscriptionStatus).toBe('EXPIRED');
    expect((await api.post(`${base}/preview`).send({ endsAt: new Date().toISOString() }).expect(200)).body.data.blocked.code).toBe('PERIOD_NOT_RUNNING');
  });

  it('lists the month’s invoices and credit notes with totals, and exports them as CSV', async () => {
    if (!E2E_DB_ENABLED) return;
    const { invoice } = await paidTenant();
    const api = authed(app, await adminToken());
    const ist = new Date(invoice.issuedAt.getTime() + 330 * 60_000).toISOString().slice(0, 7);
    const register = (await api.get('/api/v1/platform/billing/invoice-register').query({ month: ist }).expect(200)).body.data;
    expect(register.timeZone).toBe('Asia/Kolkata');
    const row = register.items.find((i: { id: string }) => i.id === invoice.id);
    expect(row).toMatchObject({ documentType: 'INVOICE', netPaise: 300_000, taxPaise: 54_000, totalPaise: 354_000 });
    expect(register.totals.net.totalPaise).toBe(register.totals.invoices.totalPaise - register.totals.creditNotes.totalPaise);
    expect((await api.get('/api/v1/platform/billing/invoice-register').query({ month: '2026-13' })).status).toBe(400);

    const csv = await api.get('/api/v1/platform/billing/invoice-register/export').query({ month: ist }).expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text).toContain(invoice.invoiceNumber);
    expect(csv.text).toContain('"3000.00"');
    const audited = await sys(() => prisma.platformAuditLog.findFirst({ where: { platformAction: 'platform_invoice_register_export' }, orderBy: { createdAt: 'desc' } }));
    expect(audited).not.toBeNull();
  });

  it('keeps every Enterprise terms change in a history and tells the workspace, without the internal note', async () => {
    if (!E2E_DB_ENABLED) return;
    const { ctx } = await paidTenant();
    const api = authed(app, await adminToken());
    queued.length = 0;
    await api.put(`/api/v1/platform/tenants/${ctx.companyId}/plan-override`).send({ label: 'Enterprise', maxUsers: 40, agreedYearlyPaise: 12_000_000, notes: 'secret discount', reason: 'Signed deal', requestId: randomUUID() }).expect(200);
    await api.put(`/api/v1/platform/tenants/${ctx.companyId}/plan-override`).send({ label: 'Enterprise', maxUsers: 60, agreedYearlyPaise: 12_000_000, notes: 'secret discount', reason: 'More users agreed', requestId: randomUUID() }).expect(200);
    await api.delete(`/api/v1/platform/tenants/${ctx.companyId}/plan-override`).send({ reason: 'Deal ended', requestId: randomUUID() }).expect(200);
    const history = (await api.get(`/api/v1/platform/tenants/${ctx.companyId}/plan-override/history`).expect(200)).body.data;
    expect(history.map((h: { change: string; reason: string }) => `${h.change}:${h.reason}`)).toEqual(['clear:Deal ended', 'set:More users agreed', 'set:Signed deal']);
    expect(history[1].before).toMatchObject({ maxUsers: 40 });
    expect(history[1].after).toMatchObject({ maxUsers: 60 });
    expect(history[0].noticeSentTo).toBeGreaterThanOrEqual(1);
    expect(queued.filter((q) => q.subject.includes('Enterprise terms'))).toHaveLength(3 * history[0].noticeSentTo);
  });

  it('refuses to delete a company that has invoices, and the test cleanup deletes the invoices first', async () => {
    if (!E2E_DB_ENABLED) return;
    const code = uniqueCode('E2EFK');
    const company = await sys(() => prisma.company.create({ data: { companyCode: code, companyName: `FK ${code}` } }));
    await sys(() => invoices.createInvoice({ companyId: company.id, plan: 'PRO', billingCycle: 'MONTHLY', amountPaise: 100_000 }));
    const err = await sys(() => prisma.company.delete({ where: { id: company.id } })).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
    expect((err as Prisma.PrismaClientKnownRequestError).code).toBe('P2003');
    await sys(() => deleteTestCompanies(prisma, [company.id]));
    expect(await sys(() => prisma.company.findUnique({ where: { id: company.id } }))).toBeNull();
  });

  it('a step-up pass alone gives nothing to someone who is not a platform admin', async () => {
    if (!E2E_DB_ENABLED) return;
    const { ctx, payment } = await paidTenant();
    const res = await authed(app, ctx.token)
      .set(PLATFORM_STEP_UP_HEADER, platformStepUpPass(app, ctx.token))
      .post(`/api/v1/platform/tenants/${ctx.companyId}/billing/payments/${payment.id}/refunds`)
      .send({ amountPaise: 1000, reference: 'UTR-X', refundedOn: new Date().toISOString().slice(0, 10), reason, requestId: randomUUID() });
    expect(res.status).toBe(403);
    expect(res.body.error.code).not.toBe('PLATFORM_STEP_UP_REQUIRED');
  });
});
