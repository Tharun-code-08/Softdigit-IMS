import { randomBytes } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import type { EinvoiceDocumentType } from '@prisma/client';
import type { Response } from 'supertest';
import { buildCreditNotePdfViewModel, renderCreditNoteHtml } from '../src/common/pdf/builders/credit-note.builder';
import { buildInvoicePdfViewModel, loadInvoiceForPdf, renderInvoiceHtml } from '../src/common/pdf/builders/invoice.builder';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { gstinCheckChar } from '../src/common/utils/gstin';
import { PrismaService } from '../src/prisma/prisma.service';
import { activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, grLineItem, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { settleRelay } from './helpers/relay';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Invoice = { id: string; invoiceNumber: string };
type Einvoice = { id: string; status: string; provider: string | null; irn: string | null; ackNumber: string | null; errorCode: string | null; errorMessage: string | null; requests: number; cancelReason: string | null; signedQrCode?: string | null };
type PortalRegistration = { id: string; gstin: string; gspProvider: string | null; gspUsername: string | null; gspVerifiedAt: string | null; einvoiceEnabled: boolean; providerTestOnly: boolean; missing: string[]; einvoices: Record<string, number> };

const gstin = (stateAndPan: string) => `${stateAndPan}${gstinCheckChar(stateAndPan)}`;
/** The data a portal-signed JWS carries. */
const signedData = (jws: string) => JSON.parse(JSON.parse(Buffer.from(jws.split('.')[1], 'base64url').toString()).data);

/**
 * E-invoicing through the mock GST portal provider (accounting roadmap slice 4.5a): credentials per GSTIN verified and
 * kept in the vault, e-invoicing switched on only when nothing is missing, B2B invoices, credit notes and POS sales
 * asked for in their own transaction and registered by the worker, B2C sales left alone, an incomplete document failed
 * with the reason and asked for again, voiding refused while an IRN is live, and an IRN cancelled within 24 hours.
 */
describe('E-invoicing (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(300_000);
  const saved = { keys: process.env.SECRET_VAULT_KEYS, active: process.env.SECRET_VAULT_ACTIVE_KEY };

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.SECRET_VAULT_KEYS = `e2e1:${randomBytes(32).toString('base64')}`;
    process.env.SECRET_VAULT_ACTIVE_KEY = 'e2e1';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (app) await app.close();
    process.env.SECRET_VAULT_KEYS = saved.keys;
    process.env.SECRET_VAULT_ACTIVE_KEY = saved.active;
  });

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);
  const messageOf = (res: Response) => String(res.body?.error?.message ?? res.body?.message ?? '');

  /** The invoice-created emails queued for an invoice. */
  const emailsOf = (invoiceId: string) => asSystem(() => prisma.documentEmailOutbox.findMany({ where: { entityType: 'invoice', entityId: invoiceId }, orderBy: { createdAt: 'asc' } }));
  const emailOf = async (invoiceId: string, timeoutMs = 20_000) => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const [email] = await emailsOf(invoiceId);
      if (email) return email;
      if (Date.now() > deadline) throw new Error(`No email was queued for invoice ${invoiceId}`);
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  };

  /** The worker runs in the background: waits for a document's e-invoice to reach a status. */
  const einvoiceOf = async (documentType: EinvoiceDocumentType, documentId: string, status: string, timeoutMs = 20_000) => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const row = await asSystem(() => prisma.einvoiceDocument.findFirst({ where: { documentType, documentId } }));
      if (row?.status === status) return row;
      if (Date.now() > deadline) throw new Error(`The e-invoice of ${documentType} ${documentId} is ${row?.status ?? 'missing'}, not ${status} (${row?.errorCode ?? ''} ${row?.errorMessage ?? ''})`);
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  };

  it('registers B2B documents with the portal once credentials verify, and keeps voiding and cancelling in step', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    await activateBooks(app, ctx);

    // The shop sells under a Karnataka GSTIN whose registration has no city or PIN code yet.
    const ownGstin = gstin('29AAACW1234K1Z');
    const registration = ok<{ id: string }>(await api.post('/api/v1/accounting/tax/registrations').send({ gstin: ownGstin, legalName: 'Welsolved Retail Pvt Ltd', tradeName: 'Welsolved', address: '12 MG Road' }));
    ok(await api.patch(`/api/v1/accounting/tax/shops/${ctx.shopId}/registration`).send({ gstRegistrationId: registration.id }));
    const portal = `/api/v1/accounting/gst-portal/registrations/${registration.id}`;
    const secretName = `gsp.${registration.id}`;

    const overview = ok<{ providers: { name: string; testOnly: boolean }[]; registrations: PortalRegistration[] }>(await api.get('/api/v1/accounting/gst-portal'));
    // Other providers may be offered too (Masters India always, Adaequare once configured); the mock one must be there.
    expect(overview.providers).toContainEqual(expect.objectContaining({ name: 'MOCK', testOnly: true }));
    expect(overview.registrations.find((r) => r.id === registration.id)).toMatchObject({
      gstin: ownGstin,
      einvoiceEnabled: false,
      missing: ['Add the city.', 'Add the PIN code.', 'Save the GST portal credentials and verify them.'],
    });
    const early = await api.patch(`${portal}/einvoicing`).send({ enabled: true });
    expect(early.status).toBe(400);
    expect(messageOf(early)).toContain('Add the city.');

    // Credentials the portal refuses are not kept; ones it accepts are, the password only in the vault.
    const refused = await api.put(`${portal}/credentials`).send({ provider: 'MOCK', username: 'welsolved_api', password: 'invalid' });
    expect(refused.status).toBe(400);
    expect(messageOf(refused)).toContain('AUTH-1005');
    expect(await asSystem(() => prisma.tenantSecret.count({ where: { companyId: ctx.companyId, name: secretName } }))).toBe(0);
    expect((await api.put(`${portal}/credentials`).send({ provider: 'NIC', username: 'welsolved_api', password: 'secret1' })).status).toBe(400);

    const password = `mock-${randomBytes(6).toString('hex')}`;
    const verified = ok<PortalRegistration>(await api.put(`${portal}/credentials`).send({ provider: 'MOCK', username: 'welsolved_api', password }));
    expect(verified).toMatchObject({ gspProvider: 'MOCK', gspUsername: 'welsolved_api', providerTestOnly: true, missing: ['Add the city.', 'Add the PIN code.'] });
    expect(verified.gspVerifiedAt).toBeTruthy();
    expect(JSON.stringify(verified)).not.toContain(password);
    const secret = await asSystem(() => prisma.tenantSecret.findFirstOrThrow({ where: { companyId: ctx.companyId, name: secretName } }));
    expect(JSON.stringify(secret)).not.toContain(password);
    ok(await api.post(`${portal}/verify`));

    // With the city and PIN code on the registration, e-invoicing switches on.
    ok(await api.patch(`/api/v1/accounting/tax/registrations/${registration.id}`).send({ location: 'Bengaluru', pincode: '560001' }));
    expect((await api.patch(`/api/v1/accounting/tax/registrations/${registration.id}`).send({ pincode: '5600' })).status).toBe(400);
    expect(ok<PortalRegistration>(await api.patch(`${portal}/einvoicing`).send({ enabled: true }))).toMatchObject({ einvoiceEnabled: true, missing: [] });

    const newCustomer = (name: string, data: { taxId?: string; street?: string; city?: string; postalCode?: string; state?: string; email?: string }) =>
      asSystem(() => prisma.customer.create({ data: { shopId: ctx.shopId, customerCode: uniqueCode('C'), customerName: `${name} ${uniqueCode('')}`, ...data } }));
    const buyerGstin = gstin('27AAPFU0939F1Z');
    const puneBuyer = await newCustomer('Pune Mart', { taxId: buyerGstin, street: '9 FC Road', city: 'Pune', postalCode: '411004', state: 'Maharashtra', email: `pune-${uniqueCode('m')}@example.test` });
    const consumer = await newCustomer('Walk-in', { state: 'Karnataka', email: `walkin-${uniqueCode('m')}@example.test` });
    const saree = (quantity: number, unitPrice = 10000) => ({ description: 'Silk saree', quantity, unitPrice, gstRate: 5, hsnCode: '500710' });

    // A B2B invoice asks for its e-invoice in its own transaction; a B2C invoice gets none.
    const b2b = ok<Invoice>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: puneBuyer.id, invoiceDate: today, items: [saree(2)] }));
    const asked = ok<{ einvoice: Einvoice | null }>(await api.get(`/api/v1/invoices/${b2b.id}`)).einvoice;
    expect(asked).toMatchObject({ requests: 1 });
    expect(['PENDING', 'GENERATED']).toContain(asked!.status);
    const b2c = ok<Invoice>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: consumer.id, invoiceDate: today, items: [saree(1)] }));
    expect(ok<{ einvoice: Einvoice | null }>(await api.get(`/api/v1/invoices/${b2c.id}`)).einvoice).toBeNull();
    // An invoice without an e-invoice is emailed as it is made.
    expect(await emailsOf(b2c.id)).toEqual([expect.objectContaining({ trigger: 'AUTO' })]);

    // The worker registers it: the IRN, acknowledgement and the signed QR code with the invoice's details (IGST, to Maharashtra).
    await settleRelay(app, ctx.companyId);
    const generated = await einvoiceOf('INVOICE', b2b.id, 'GENERATED');
    expect(generated).toMatchObject({ provider: 'MOCK', errorCode: null });
    expect(generated.irn).toMatch(/^[0-9a-f]{64}$/);
    expect(generated.ackNumber).toMatch(/^1\d{14}$/);
    expect(signedData(generated.signedQrCode!)).toMatchObject({ SellerGstin: ownGstin, BuyerGstin: buyerGstin, DocNo: b2b.invoiceNumber, DocTyp: 'INV', TotInvVal: 21000, ItemCnt: 1, MainHsnCode: '500710', Irn: generated.irn });
    expect(signedData(generated.signedInvoice!)).toMatchObject({
      SellerDtls: { Gstin: ownGstin, LglNm: 'Welsolved Retail Pvt Ltd', Loc: 'Bengaluru', Pin: 560001, Stcd: '29' },
      BuyerDtls: { Gstin: buyerGstin, Loc: 'Pune', Pin: 411004, Stcd: '27', Pos: '27' },
      ValDtls: { AssVal: 20000, IgstVal: 1000, CgstVal: 0, TotInvVal: 21000 },
    });
    // Its email waited for the IRN, so the PDF the customer gets carries it.
    const heldEmail = await emailOf(b2b.id);
    expect(heldEmail.trigger).toBe('AUTO');
    expect(heldEmail.createdAt.getTime()).toBeGreaterThanOrEqual(generated.generatedAt!.getTime());
    expect(await emailsOf(b2b.id)).toHaveLength(1);
    const listed = ok<Einvoice[]>(await api.get('/api/v1/accounting/einvoices').query({ status: 'GENERATED' }));
    expect(listed.map((e) => e.id)).toContain(generated.id);

    // Every provider call is logged: the refused sign-in, the accepted ones, the registration.
    const calls = ok<{ operation: string; success: boolean; errorCode: string | null }[]>(await api.get('/api/v1/accounting/gst-portal/requests'));
    expect(calls).toEqual(expect.arrayContaining([expect.objectContaining({ operation: 'AUTHENTICATE', success: false, errorCode: 'AUTH-1005' }), expect.objectContaining({ operation: 'AUTHENTICATE', success: true }), expect.objectContaining({ operation: 'GENERATE_IRN', success: true })]));

    // The invoice cannot be voided while its IRN is live; cancelled at the portal, it can, and the number cannot be registered again.
    const blocked = await api.post(`/api/v1/invoices/${b2b.id}/void`).send({ reason: 'Wrong rate' });
    expect(blocked.status).toBe(400);
    expect(messageOf(blocked)).toContain('live IRN');
    expect((await api.post(`/api/v1/accounting/einvoices/${generated.id}/cancel`).send({ reason: 'WRONG', remark: 'x' })).status).toBe(400);
    const cancelled = ok<Einvoice>(await api.post(`/api/v1/accounting/einvoices/${generated.id}/cancel`).send({ reason: 'DATA_ENTRY_MISTAKE', remark: 'Wrong rate' }));
    expect(cancelled).toMatchObject({ status: 'CANCELLED', cancelReason: 'DATA_ENTRY_MISTAKE', irn: generated.irn });
    expect((await api.post(`/api/v1/accounting/einvoices/${generated.id}/cancel`).send({ reason: 'OTHERS', remark: 'again' })).status).toBe(400);
    ok(await api.post(`/api/v1/invoices/${b2b.id}/void`).send({ reason: 'Wrong rate' }));
    const again = await api.post('/api/v1/accounting/einvoices/generate').send({ documentType: 'INVOICE', documentId: b2b.id });
    expect(again.status).toBe(400);
    expect(messageOf(again)).toContain('cancelled');

    // A buyer without a PIN code: the e-invoice fails with what is missing; fixed and asked for again, it is registered.
    const noPin = await newCustomer('Residency Traders', { taxId: gstin('29AABCT1332L1Z'), street: '4 Residency Road', city: 'Bengaluru', state: 'Karnataka' });
    const second = ok<Invoice>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: noPin.id, invoiceDate: today, items: [saree(1)] }));
    await settleRelay(app, ctx.companyId);
    const failed = await einvoiceOf('INVOICE', second.id, 'FAILED');
    expect(failed.errorCode).toBe('INCOMPLETE');
    expect(failed.errorMessage).toContain('has no valid PIN code');
    await asSystem(() => prisma.customer.update({ where: { id: noPin.id }, data: { postalCode: '560025' } }));
    const retried = ok<Einvoice>(await api.post('/api/v1/accounting/einvoices/generate').send({ documentType: 'INVOICE', documentId: second.id }));
    expect(retried).toMatchObject({ requests: 2, errorCode: null });
    await settleRelay(app, ctx.companyId);
    const secondIrn = await einvoiceOf('INVOICE', second.id, 'GENERATED');
    expect(signedData(secondIrn.signedInvoice!).ValDtls).toMatchObject({ CgstVal: 250, SgstVal: 250, IgstVal: 0, TotInvVal: 10500 });
    const regenerate = await api.post('/api/v1/accounting/einvoices/generate').send({ documentType: 'INVOICE', documentId: second.id });
    expect(regenerate.status).toBe(409);

    // Its PDF prints the IRN, the acknowledgement and the QR code, marked as a test IRN.
    const invoicePdf = await asSystem(async () => buildInvoicePdfViewModel(prisma, await loadInvoiceForPdf(prisma, second.id)));
    expect(invoicePdf.einvoice).toMatchObject({ irn: secondIrn.irn, ackNumber: secondIrn.ackNumber, note: expect.stringContaining('mock GST portal') });
    const html = renderInvoiceHtml(invoicePdf);
    expect(html).toContain(secondIrn.irn!);
    expect(html).toContain('data:image/png;base64');

    // A credit note against it is a CRN naming the invoice.
    const credit = ok<{ id: string; creditNumber: string }>(
      await api.post('/api/v1/credit-notes').send({ customerId: noPin.id, invoiceId: second.id, creditDate: today, reason: 'Discount', items: [saree(1, 2000)] }),
    );
    await settleRelay(app, ctx.companyId);
    const crn = await einvoiceOf('CREDIT_NOTE', credit.id, 'GENERATED');
    expect(signedData(crn.signedInvoice!)).toMatchObject({ DocDtls: { Typ: 'CRN', No: credit.creditNumber }, RefDtls: { PrecDocDtls: [{ InvNo: second.invoiceNumber }] }, ValDtls: { TotInvVal: 2100 } });
    expect(ok<{ einvoice: Einvoice | null }>(await api.get(`/api/v1/credit-notes/${credit.id}`)).einvoice).toMatchObject({ status: 'GENERATED', irn: crn.irn });
    const creditPdf = await asSystem(() => buildCreditNotePdfViewModel(prisma, credit.id));
    expect(renderCreditNoteHtml(creditPdf)).toContain(crn.irn!);

    // A POS sale to a registered business: its lines come from its sales order.
    await asSystem(() => prisma.product.update({ where: { id: ctx.productId }, data: { sellingPrice: 1000, gstRate: 18, hsnCode: '610910' } }));
    const gr = ok<{ id: string }>(
      await api.post('/api/v1/goods-receipts').send({ grDate: today, shopId: ctx.shopId, supplierName: 'Stock Supplier', items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity: 5, purchaseRate: 600 })] }),
    );
    ok(await api.post(`/api/v1/goods-receipts/${gr.id}/post`));
    const pos = ok<{ invoice: Invoice }>(
      await api.post('/api/v1/pos/sales').send({ shopId: ctx.shopId, customerId: puneBuyer.id, lines: [{ productId: ctx.productId, quantity: 2 }], payments: [{ method: 'CASH', amount: 2360 }] }),
    ).invoice;
    await settleRelay(app, ctx.companyId);
    const posIrn = await einvoiceOf('INVOICE', pos.id, 'GENERATED');
    expect(posIrn.emailPending).toBe(false);
    expect(await emailsOf(pos.id)).toEqual([]);
    expect(signedData(posIrn.signedInvoice!)).toMatchObject({ ItemList: [expect.objectContaining({ HsnCd: '610910', Qty: 2, AssAmt: 2000, IgstAmt: 360 })], ValDtls: { TotInvVal: 2360 } });

    // A failed request is withdrawn when its document is voided, and the worker leaves it alone.
    const third = ok<Invoice>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: consumer.id, invoiceDate: today, items: [saree(1)] }));
    expect(ok<{ einvoice: Einvoice | null }>(await api.get(`/api/v1/invoices/${third.id}`)).einvoice).toBeNull();
    const noStreet = await newCustomer('Kolar Stores', { taxId: gstin('29AAGCB7383J1Z'), city: 'Kolar', postalCode: '563101', state: 'Karnataka' });
    const fourth = ok<Invoice>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: noStreet.id, invoiceDate: today, items: [saree(1)] }));
    await settleRelay(app, ctx.companyId);
    await einvoiceOf('INVOICE', fourth.id, 'FAILED');
    ok(await api.post(`/api/v1/invoices/${fourth.id}/void`).send({ reason: 'Raised by mistake' }));
    expect(await einvoiceOf('INVOICE', fourth.id, 'CANCELLED')).toMatchObject({ cancelReason: 'DOCUMENT_VOID', irn: null });

    // E-invoicing off: a B2B invoice gets none, and asking for one says why.
    ok(await api.patch(`${portal}/einvoicing`).send({ enabled: false }));
    const fifth = ok<Invoice>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: puneBuyer.id, invoiceDate: today, items: [saree(1)] }));
    expect(ok<{ einvoice: Einvoice | null }>(await api.get(`/api/v1/invoices/${fifth.id}`)).einvoice).toBeNull();
    expect(await emailsOf(fifth.id)).toEqual([expect.objectContaining({ trigger: 'AUTO' })]);
    const off = await api.post('/api/v1/accounting/einvoices/generate').send({ documentType: 'INVOICE', documentId: fifth.id });
    expect(off.status).toBe(400);
    expect(messageOf(off)).toContain('E-invoicing is off');

    // The overview counts the GSTIN's e-invoices; removing the credentials forgets the password and keeps e-invoicing off.
    const counted = ok<{ registrations: PortalRegistration[] }>(await api.get('/api/v1/accounting/gst-portal')).registrations.find((r) => r.id === registration.id)!;
    expect(counted.einvoices).toEqual({ pending: 0, generated: 3, failed: 0, cancelled: 2 });
    expect(ok<PortalRegistration>(await api.delete(`${portal}/credentials`))).toMatchObject({ gspProvider: null, gspUsername: null, gspVerifiedAt: null, einvoiceEnabled: false });
    expect(await asSystem(() => prisma.tenantSecret.count({ where: { companyId: ctx.companyId, name: secretName } }))).toBe(0);
  });
});
