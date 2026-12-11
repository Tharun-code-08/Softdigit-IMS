import type { INestApplication } from '@nestjs/common';
import { DocumentEmailStatus } from '@prisma/client';
import type { Response } from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type SendResult = { sent: boolean; queued?: boolean; to: string; emailStatus: string; sentVia?: string; outboxId?: string; message?: string; draft?: { to: string; cc: string[]; subject: string; text: string; suggestions: string[]; sender: { mode: string; label: string }; warnings: string[] } };
type Invoice = { id: string; invoiceNumber: string };
type CreditNote = { id: string; creditNumber: string };

/**
 * Mail plan 2.1 over real HTTP and the real database: a document email can be previewed as a draft
 * (nothing is sent or logged), sent with the person's own recipient, copy, subject and note, and is
 * never sent twice by a double click; credit notes and statements of account email like invoices.
 */
describe('Composing a document email (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let ctx: Awaited<ReturnType<typeof seedWorkflowMasterData>>;
  let api: ReturnType<typeof authed>;
  jest.setTimeout(240_000);

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };
  const line = (description: string, unitPrice: number) => ({ description, quantity: 1, unitPrice, gstRate: 18 });
  // Issuing an invoice already sends its own automatic email; these tests look at what a person sent.
  const outboxFor = (entityId: string) => prisma.documentEmailOutbox.findMany({ where: { entityId, trigger: { not: 'AUTO' } }, orderBy: { createdAt: 'asc' } });

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    ctx = await seedWorkflowMasterData(app);
    api = authed(app, ctx.token);
    await activateBooks(app, ctx);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  it('shows the email as a draft without sending or logging anything', async () => {
    if (!E2E_DB_ENABLED) return;
    const invoice = ok<Invoice>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, invoiceDate: todayDateString(), items: [line('Consulting', 1000)] }));
    const customer = await prisma.customer.findUniqueOrThrow({ where: { id: ctx.customerId }, select: { email: true } });

    const result = ok<SendResult>(await api.post(`/api/v1/invoices/${invoice.id}/send?draft=true`).send({ cc: ['accounts@e2e.local'] }));
    expect(result).toMatchObject({ sent: false, emailStatus: 'draft', to: customer.email });
    expect(result.draft).toMatchObject({ to: customer.email, cc: ['accounts@e2e.local'] });
    expect(result.draft?.subject).toContain(invoice.invoiceNumber);
    expect(result.draft?.suggestions).toContain(customer.email?.toLowerCase());
    expect(result.draft?.sender.mode).toBe('relay');
    expect(await outboxFor(invoice.id)).toHaveLength(0);
  });

  it("sends with the person's own recipient, copy, subject and note, and a double click sends once", async () => {
    if (!E2E_DB_ENABLED) return;
    const invoice = ok<Invoice>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, invoiceDate: todayDateString(), items: [line('Support', 500)] }));
    const body = { to: 'other-buyer@e2e.local', cc: ['accounts@e2e.local'], subject: `Your invoice ${invoice.invoiceNumber}, thank you`, message: 'Thanks for the quick order.' };

    const first = ok<SendResult>(await api.post(`/api/v1/invoices/${invoice.id}/send`).send(body));
    expect(first).toMatchObject({ sent: true, to: 'other-buyer@e2e.local', sentVia: 'relay' });
    const [row] = await outboxFor(invoice.id);
    expect(row).toMatchObject({ recipient: 'other-buyer@e2e.local', cc: ['accounts@e2e.local'], subject: body.subject, status: DocumentEmailStatus.SENT, senderMode: 'relay' });
    // The audit trail names the copy too: it went to an address the customer's record may not list.
    const audit = await prisma.auditLog.findMany({ where: { entityId: invoice.id }, select: { newValues: true } });
    expect(audit.some((entry) => (entry.newValues as { cc?: string[] } | null)?.cc?.includes('accounts@e2e.local'))).toBe(true);

    // The same email again a moment later is the same send: no second row, no second email.
    const again = ok<SendResult>(await api.post(`/api/v1/invoices/${invoice.id}/send`).send(body));
    expect(again).toMatchObject({ sent: true, outboxId: first.outboxId });
    expect(await outboxFor(invoice.id)).toHaveLength(1);

    // A changed note is a different email.
    ok<SendResult>(await api.post(`/api/v1/invoices/${invoice.id}/send`).send({ ...body, message: 'A different note.' }));
    expect(await outboxFor(invoice.id)).toHaveLength(2);
  });

  it('refuses an address that is not an address, and a subject over one line', async () => {
    if (!E2E_DB_ENABLED) return;
    const invoice = ok<Invoice>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, invoiceDate: todayDateString(), items: [line('Parts', 100)] }));
    expect((await api.post(`/api/v1/invoices/${invoice.id}/send`).send({ to: 'not-an-address' })).status).toBe(400);
    expect((await api.post(`/api/v1/invoices/${invoice.id}/send`).send({ subject: 'one\r\nBcc: someone@else.com' })).status).toBe(400);
    expect(await outboxFor(invoice.id)).toHaveLength(0);
  });

  it('emails a credit note with its PDF, as a draft first', async () => {
    if (!E2E_DB_ENABLED) return;
    const invoice = ok<Invoice>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, invoiceDate: todayDateString(), items: [line('Consulting', 1000)] }));
    const credit = ok<CreditNote>(await api.post('/api/v1/credit-notes').send({ customerId: ctx.customerId, invoiceId: invoice.id, creditDate: todayDateString(), reason: 'Price agreed lower', items: [line('Price adjustment', 100)] }));

    const draft = ok<SendResult>(await api.post(`/api/v1/credit-notes/${credit.id}/send?draft=true`).send({}));
    expect(draft.draft?.subject).toContain(credit.creditNumber);
    expect(await outboxFor(credit.id)).toHaveLength(0);

    const sent = ok<SendResult>(await api.post(`/api/v1/credit-notes/${credit.id}/send`).send({ message: 'Credit for the price change.' }));
    expect(sent).toMatchObject({ sent: true, sentVia: 'relay' });
    const [row] = await outboxFor(credit.id);
    expect(row).toMatchObject({ entityType: 'credit-note', templateId: 'credit_note_customer', status: DocumentEmailStatus.SENT });
    expect(row.attachmentFilename).toMatch(/\.pdf$/);
  });

  it("emails a customer and a supplier their statement of account, and says so when there is no address", async () => {
    if (!E2E_DB_ENABLED) return;
    ok<Invoice>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: ctx.customerId, invoiceDate: todayDateString(), items: [line('Consulting', 1000)] }));

    const draft = ok<SendResult>(await api.post(`/api/v1/accounting/statements/${ctx.customerId}/send?draft=true`).send({}));
    expect(draft.draft?.subject.toLowerCase()).toContain('statement');

    const customer = ok<SendResult>(await api.post(`/api/v1/accounting/statements/${ctx.customerId}/send`).send({}));
    expect(customer).toMatchObject({ sent: true, sentVia: 'relay' });
    const [customerRow] = await outboxFor(ctx.customerId);
    expect(customerRow).toMatchObject({ entityType: 'customer-statement', templateId: 'customer_statement', status: DocumentEmailStatus.SENT });

    const supplier = ok<SendResult>(await api.post(`/api/v1/accounting/statements/suppliers/${ctx.supplierId}/send`).send({}));
    expect(supplier).toMatchObject({ sent: true });
    const [supplierRow] = await outboxFor(ctx.supplierId);
    expect(supplierRow).toMatchObject({ entityType: 'supplier-statement', templateId: 'supplier_statement' });

    // A party with no address on file needs one typed in the composer; one-click refuses and says why.
    await prisma.customer.update({ where: { id: ctx.customerId }, data: { email: null } });
    const none = await api.post(`/api/v1/accounting/statements/${ctx.customerId}/send`).send({ subject: 'No address on file, another try' });
    expect(none.status).toBe(400);
    expect(JSON.stringify(none.body)).toMatch(/email/i);
  });

  describe('a customer with no email address on record', () => {
    const tag = Date.now().toString(36);
    const newCustomer = async (name: string, email?: string) =>
      ok<{ id: string }>(await api.post('/api/v1/customers').send({ customerName: `${name} ${tag}`, shopId: ctx.shopId, ...(email ? { email } : {}) }));
    const errorOf = (res: Response) => (res.body as { error?: { code?: string; message?: string } }).error ?? {};

    it('refuses the one-click send, with a code the app opens the composer on, and sends nothing', async () => {
      if (!E2E_DB_ENABLED) return;
      const customer = await newCustomer('Walk-in without email');
      const invoice = ok<Invoice>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: customer.id, invoiceDate: todayDateString(), items: [line('Counter sale', 250)] }));

      for (const body of [{}, { subject: 'No address typed yet' }, { cc: ['accounts@e2e.local'] }]) {
        const res = await api.post(`/api/v1/invoices/${invoice.id}/send`).send(body);
        expect(res.status).toBe(400);
        expect(errorOf(res).code).toBe('EMAIL_RECIPIENT_MISSING');
        expect(errorOf(res).message).toMatch(/Walk-in without email.*Edit and send/);
      }
      expect(await outboxFor(invoice.id)).toHaveLength(0);
    });

    it('opens the composer with an empty To and a warning, recording and sending nothing', async () => {
      if (!E2E_DB_ENABLED) return;
      const customer = await newCustomer('Drafted without email');
      const invoice = ok<Invoice>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: customer.id, invoiceDate: todayDateString(), items: [line('Counter sale', 100)] }));

      const result = ok<SendResult>(await api.post(`/api/v1/invoices/${invoice.id}/send?draft=true`).send({}));
      expect(result).toMatchObject({ sent: false, emailStatus: 'draft', to: '' });
      expect(result.draft).toMatchObject({ to: '', suggestions: [] });
      expect(result.draft?.subject).toContain(invoice.invoiceNumber);
      expect(result.draft?.warnings.join(' ')).toMatch(/No email address is saved on the record/);
      expect(await outboxFor(invoice.id)).toHaveLength(0);

      // An address typed in the composer is checked in the preview as well.
      expect((await api.post(`/api/v1/invoices/${invoice.id}/send?draft=true`).send({ to: 'not-an-address' })).status).toBe(400);
      const typed = ok<SendResult>(await api.post(`/api/v1/invoices/${invoice.id}/send?draft=true`).send({ to: 'Typed@E2E.local' }));
      expect(typed.draft?.to).toBe('typed@e2e.local');
    });

    it('sends to the address typed in the composer, audits it, and leaves the customer record alone', async () => {
      if (!E2E_DB_ENABLED) return;
      const customer = await newCustomer('Typed recipient');
      const invoice = ok<Invoice>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: customer.id, invoiceDate: todayDateString(), items: [line('Counter sale', 400)] }));

      const sent = ok<SendResult>(await api.post(`/api/v1/invoices/${invoice.id}/send`).send({ to: 'Typed-Buyer@e2e.local', message: 'Thank you for visiting.' }));
      expect(sent).toMatchObject({ sent: true, to: 'typed-buyer@e2e.local', sentVia: 'relay' });
      const [row] = await outboxFor(invoice.id);
      expect(row).toMatchObject({ recipient: 'typed-buyer@e2e.local', status: DocumentEmailStatus.SENT, senderMode: 'relay' });
      const audit = await prisma.auditLog.findMany({ where: { entityId: invoice.id }, select: { newValues: true } });
      expect(audit.some((entry) => (entry.newValues as { recipient?: string } | null)?.recipient === 'typed-buyer@e2e.local')).toBe(true);
      expect((await prisma.customer.findUniqueOrThrow({ where: { id: customer.id }, select: { email: true } })).email).toBeNull();
    });

    it('works the same for a statement of account', async () => {
      if (!E2E_DB_ENABLED) return;
      const customer = await newCustomer('Statement without email');
      ok<Invoice>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: customer.id, invoiceDate: todayDateString(), items: [line('Consulting', 900)] }));

      const refused = await api.post(`/api/v1/accounting/statements/${customer.id}/send`).send({});
      expect(refused.status).toBe(400);
      expect(errorOf(refused).code).toBe('EMAIL_RECIPIENT_MISSING');
      const draft = ok<SendResult>(await api.post(`/api/v1/accounting/statements/${customer.id}/send?draft=true`).send({}));
      expect(draft.draft).toMatchObject({ to: '' });
      const sent = ok<SendResult>(await api.post(`/api/v1/accounting/statements/${customer.id}/send`).send({ to: 'accounts-payable@e2e.local' }));
      expect(sent).toMatchObject({ sent: true, to: 'accounts-payable@e2e.local', sentVia: 'relay' });
    });

    it('works for a quotation once it has been sent, and reports how the first send went out', async () => {
      if (!E2E_DB_ENABLED) return;
      const customer = await newCustomer('Quote buyer', 'quote-buyer@e2e.local');
      const quote = ok<{ id: string; quoteNumber: string }>(await api.post('/api/v1/sales-quotations').send({ customerId: customer.id, items: [{ productId: ctx.productId, quantity: 1, unitPrice: 100 }] }));

      // The first send goes to the customer's address; the page learns who got it and how, not a made-up sender.
      const first = ok<{ emailDelivery?: Record<string, unknown> }>(await api.post(`/api/v1/sales-quotations/${quote.id}/send`).send({}));
      expect(first.emailDelivery).toEqual({ to: 'quote-buyer@e2e.local', sentVia: 'relay' });

      await prisma.customer.update({ where: { id: customer.id }, data: { email: null } });
      const refused = await api.post(`/api/v1/sales-quotations/${quote.id}/send`).send({});
      expect(refused.status).toBe(400);
      expect(errorOf(refused).code).toBe('EMAIL_RECIPIENT_MISSING');
      const draft = ok<SendResult>(await api.post(`/api/v1/sales-quotations/${quote.id}/send?draft=true`).send({}));
      expect(draft.draft).toMatchObject({ to: '' });
      const typed = ok<SendResult>(await api.post(`/api/v1/sales-quotations/${quote.id}/send?resend=true`).send({ to: 'purchasing@e2e.local' }));
      expect(typed).toMatchObject({ sent: true, to: 'purchasing@e2e.local', sentVia: 'relay' });
    });
  });
});
