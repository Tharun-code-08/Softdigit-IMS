import { DocumentEmailStatus, DocumentEmailTrigger } from '@prisma/client';
import { RequestContextStore } from '../../common/context/request-context';
import { MailRefusedError } from '../../common/mail/mail-failure';
import { BusinessMailService } from '../business-mail/business-mail.service';
import { FakeOutbox } from '../business-mail/fake-outbox.testing';
import { DocumentEmailService } from './document-email.service';

const COMPANY = '11111111-1111-4111-8111-111111111111';
const INVOICE = '22222222-2222-4222-8222-222222222222';
const user = { id: '33333333-3333-4333-8333-333333333333' } as never;

function setup(over: { sendInvoiceCreated?: jest.Mock; renderPdf?: jest.Mock; suppressed?: string[] } = {}) {
  const outbox = new FakeOutbox();
  const suppressed = over.suppressed ?? [];
  const prisma = {
    documentEmailOutbox: outbox,
    companyEmailSuppression: { findMany: jest.fn(async ({ where }: any) => where.email.in.filter((e: string) => suppressed.includes(e)).map((email: string) => ({ email }))) },
    emailDeliveryLog: { createMany: jest.fn() },
    customer: { findFirst: jest.fn().mockResolvedValue({ email: 'Buyer@Acme.test' }) },
    partyContact: { findMany: jest.fn().mockResolvedValue([{ email: 'accounts@acme.test' }, { email: 'buyer@acme.test' }]) },
    paymentReceipt: { findUnique: jest.fn().mockResolvedValue({ reversedAt: null }) },
  };
  const queue = { add: jest.fn().mockResolvedValue(undefined) };
  const mail = {
    sendPaymentReceived: jest.fn().mockResolvedValue({ messageId: '<pay@x>', providerMessageId: 'ses-pay', sentVia: 'relay' }),
    sendInvoiceCreated: over.sendInvoiceCreated ?? jest.fn().mockResolvedValue({ messageId: '<inv@x>', providerMessageId: 'ses-inv', sentVia: 'relay' }),
    sendTenantMail: jest.fn(),
    describeBusinessSender: jest.fn().mockResolvedValue({ mode: 'relay', fromName: 'Acme', fromEmail: 'no-reply@x.test', replyTo: 'shop@acme.test' }),
  };
  const documentPdf = {
    renderInvoicePdfByIdWithRetry: over.renderPdf ?? jest.fn().mockResolvedValue({ buffer: Buffer.from('pdf'), filename: 'INV-1.pdf' }),
    renderPaymentReceiptPdfByIdWithRetry: jest.fn().mockResolvedValue({ buffer: Buffer.from('pdf'), filename: 'RCPT-1.pdf' }),
  };
  const emailNotifications = { logDelivery: jest.fn().mockResolvedValue(undefined) };
  const audit = { log: jest.fn().mockResolvedValue(undefined) };
  const businessMail = new BusinessMailService(prisma as never, mail as never, queue as never);
  const service = new DocumentEmailService(prisma as never, documentPdf as never, mail as never, emailNotifications as never, audit as never, {} as never, businessMail, queue as never);
  const send = (over2: Record<string, unknown> = {}) =>
    service.sendInvoiceEmail(user, {
      invoiceId: INVOICE,
      companyId: COMPANY,
      shopId: '44444444-4444-4444-8444-444444444444',
      recipient: 'Buyer@Acme.test',
      content: {} as never,
      prepared: { subject: 's', text: 't', html: '<p>t</p>' },
      documentNumber: 'INV-1',
      trigger: DocumentEmailTrigger.MANUAL,
      ...over2,
    });
  return { service, outbox, prisma, queue, mail, documentPdf, audit, emailNotifications, send };
}

describe('DocumentEmailService: sending a document', () => {
  it('sends the document with its PDF, and tells the caller how it went out', async () => {
    const { send, outbox, mail } = setup();
    const result = await send();
    expect(result).toMatchObject({ sent: true, emailStatus: 'sent', pdfAttached: true, sentVia: 'relay', to: 'buyer@acme.test' });
    expect(mail.sendInvoiceCreated).toHaveBeenCalledTimes(1);
    expect(outbox.rows[0]).toMatchObject({ status: DocumentEmailStatus.SENT, senderMode: 'relay', providerMessageId: 'ses-inv', recipient: 'buyer@acme.test', processingAt: null, attachmentFilename: 'INV-1.pdf' });
  });

  it('sends once when two workers process the same row at the same moment', async () => {
    const { service, outbox, mail, send } = setup();
    // Created, but not yet processed: as a queued row waiting for its job.
    const { outboxId } = await send({ trigger: DocumentEmailTrigger.AUTO }).then(async () => ({ outboxId: outbox.rows[0].id }));
    Object.assign(outbox.rows[0], { status: DocumentEmailStatus.PENDING_PDF, sentAt: null, processingAt: null, attempts: 0 });
    mail.sendInvoiceCreated.mockClear();
    const results = await Promise.all([service.processOutbox(outboxId), service.processOutbox(outboxId)]);
    expect(mail.sendInvoiceCreated).toHaveBeenCalledTimes(1);
    expect(results.filter((r) => r.sent)).toHaveLength(1);
    expect(results.find((r) => !r.sent)).toMatchObject({ queued: true, message: 'This email is already being sent.' });
  });

  it('answers a repeated manual send within a minute with the first one, and sends nothing new', async () => {
    const { send, mail, outbox } = setup();
    await send();
    const again = await send();
    expect(again).toMatchObject({ sent: true, message: 'This email was already sent.' });
    expect(mail.sendInvoiceCreated).toHaveBeenCalledTimes(1);
    expect(outbox.rows).toHaveLength(1);
  });

  it('sends again when the person asks for a resend', async () => {
    const { send, mail } = setup();
    await send();
    await send({ trigger: DocumentEmailTrigger.RESEND });
    expect(mail.sendInvoiceCreated).toHaveBeenCalledTimes(2);
  });

  it('merges two requests that carry the same Idempotency-Key, whatever the time between them', async () => {
    const { send, mail, outbox } = setup();
    await RequestContextStore.run({ requestId: 'r1', idempotencyKey: 'abc-123' }, () => send({ trigger: DocumentEmailTrigger.RESEND }));
    const second = await RequestContextStore.run({ requestId: 'r2', idempotencyKey: 'abc-123' }, () => send({ trigger: DocumentEmailTrigger.RESEND }));
    expect(second.message).toBe('This email was already sent.');
    expect(mail.sendInvoiceCreated).toHaveBeenCalledTimes(1);
    expect(outbox.rows).toHaveLength(1);
    expect(outbox.rows[0].idempotencyKey).toBe(`invoice:${INVOICE}:abc-123`);
  });

  it('fails at once, with the reason, when the workspace may not send, and does not retry', async () => {
    const sendInvoiceCreated = jest.fn().mockRejectedValue(new MailRefusedError('NO_SENDER', 'Configure and verify a sender email.'));
    const { send, outbox, queue, audit } = setup({ sendInvoiceCreated });
    await expect(send()).rejects.toThrow('Configure and verify a sender email.');
    expect(outbox.rows[0]).toMatchObject({ status: DocumentEmailStatus.FAILED, failureCode: 'NO_SENDER', processingAt: null });
    expect(queue.add).not.toHaveBeenCalled();
    expect(audit.log).toHaveBeenCalledTimes(1);
  });

  it('refuses an address this workspace has bounced to, before any mail is sent', async () => {
    const { send, outbox, mail } = setup({ suppressed: ['buyer@acme.test'] });
    await expect(send()).rejects.toThrow(/no longer receives email from your workspace/);
    expect(outbox.rows[0]).toMatchObject({ status: DocumentEmailStatus.FAILED, failureCode: 'SUPPRESSED' });
    expect(mail.sendInvoiceCreated).not.toHaveBeenCalled();
  });

  it('retries in the background when the mail server fails for a reason that can pass', async () => {
    const sendInvoiceCreated = jest.fn().mockRejectedValue(new Error('connect ECONNRESET'));
    const { send, outbox, queue } = setup({ sendInvoiceCreated });
    const result = await send();
    expect(result).toMatchObject({ sent: false, queued: true });
    expect(outbox.rows[0]).toMatchObject({ status: DocumentEmailStatus.PENDING_SEND, retryCount: 1, processingAt: null });
    expect(queue.add).toHaveBeenCalledWith('retry', { outboxId: outbox.rows[0].id }, expect.objectContaining({ delay: expect.any(Number) }));
  });

  it('retries when the PDF cannot be rendered yet, and leaves the row waiting for its PDF', async () => {
    const renderPdf = jest.fn().mockRejectedValue(new Error('browser busy'));
    const { send, outbox, mail } = setup({ renderPdf });
    const result = await send();
    expect(result.queued).toBe(true);
    expect(outbox.rows[0]).toMatchObject({ status: DocumentEmailStatus.PENDING_PDF, lastError: 'browser busy' });
    expect(mail.sendInvoiceCreated).not.toHaveBeenCalled();
  });

  it('does not send the receipt of a payment that was reversed while its email waited', async () => {
    const { service, outbox, prisma, mail, documentPdf } = setup();
    mail.sendPaymentReceived.mockRejectedValueOnce(new Error('connect ECONNRESET'));
    const first = await service.sendPaymentEmail(user, {
      paymentId: INVOICE,
      companyId: COMPANY,
      shopId: '44444444-4444-4444-8444-444444444444',
      recipient: 'Buyer@Acme.test',
      content: {} as never,
      prepared: { subject: 's', text: 't', html: '<p>t</p>' },
      documentNumber: 'RCPT-1',
      trigger: DocumentEmailTrigger.MANUAL,
    });
    expect(first).toMatchObject({ sent: false, queued: true });
    prisma.paymentReceipt.findUnique.mockResolvedValue({ reversedAt: new Date() });
    const message = 'The receipt was reversed, so this email is not sent.';
    await expect(service.processOutbox(outbox.rows[0].id)).rejects.toThrow(message);
    expect(outbox.rows[0]).toMatchObject({ status: DocumentEmailStatus.FAILED, lastError: message, nextRetryAt: null });
    expect(mail.sendPaymentReceived).toHaveBeenCalledTimes(1);
    expect(documentPdf.renderPaymentReceiptPdfByIdWithRetry).toHaveBeenCalledTimes(1);
  });

  it('notes on the document, once, when a send fails for good after every retry', async () => {
    const renderPdf = jest.fn().mockRejectedValue(new Error('browser busy'));
    const { send, service, outbox, audit } = setup({ renderPdf });
    await send();
    outbox.rows[0].retryCount = 5;
    audit.log.mockClear();
    await service.scheduleBackgroundRetry(outbox.rows[0].id, 'browser busy');
    expect(outbox.rows[0]).toMatchObject({ status: DocumentEmailStatus.FAILED, failureCode: 'PDF_FAILED' });
    expect(audit.log).toHaveBeenCalledTimes(1);
    await service.scheduleBackgroundRetry(outbox.rows[0].id, 'browser busy');
    expect(audit.log).toHaveBeenCalledTimes(1);
  });

  it('sends a mail that holds its own content as stored, without rendering a PDF', async () => {
    const { service, outbox, mail, documentPdf } = setup();
    mail.sendTenantMail.mockResolvedValue({ messageId: '<r@x>', providerMessageId: 'ses-r', sentVia: 'workspace' });
    const row = await outbox.create({
      data: {
        entityType: 'rfq', entityId: null, documentNumber: '', templateId: 'rfq_invite', companyId: COMPANY, recipient: 'sup@x.test',
        status: DocumentEmailStatus.PENDING_SEND, trigger: DocumentEmailTrigger.AUTO, subject: 'RFQ', bodyText: 't', bodyHtml: '<p>t</p>', cc: [], bcc: [],
        payloadJson: { kind: 'prepared', fromName: 'Ramraj' },
      },
    });
    const result = await service.processOutbox(row.id);
    expect(result).toMatchObject({ sent: true, pdfAttached: false, sentVia: 'workspace' });
    expect(documentPdf.renderInvoicePdfByIdWithRetry).not.toHaveBeenCalled();
    expect(outbox.get(row.id)).toMatchObject({ status: DocumentEmailStatus.SENT, senderMode: 'workspace' });
  });

  it('will not send again, from the log, a mail that carried a file that is not kept', async () => {
    const { service, outbox } = setup();
    const row = await outbox.create({
      data: {
        entityType: 'statement', entityId: null, documentNumber: '', templateId: 'statement', companyId: COMPANY, recipient: 'c@x.test',
        status: DocumentEmailStatus.PENDING_SEND, trigger: DocumentEmailTrigger.AUTO, subject: 'S', bodyText: 't', bodyHtml: 'h', cc: [], bcc: [],
        payloadJson: { kind: 'prepared', transientAttachments: true },
      },
    });
    await expect(service.processOutbox(row.id)).rejects.toThrow(/send it again from where it came from/);
    expect(outbox.get(row.id)).toMatchObject({ status: DocumentEmailStatus.FAILED, failureCode: 'STUCK' });
  });
});

describe('DocumentEmailService: the composer', () => {
  it('sends a changed email even when the plain one went a moment ago, with its copies', async () => {
    const { send, mail, outbox } = setup();
    await send();
    const again = await send({ compose: { message: 'Please pay by Friday', cc: ['boss@acme.test'] } });
    expect(again).toMatchObject({ sent: true });
    expect(mail.sendInvoiceCreated).toHaveBeenCalledTimes(2);
    const args = mail.sendInvoiceCreated.mock.calls[1][0];
    expect(args.overrides.text).toMatch(/^Please pay by Friday\n\n/);
    expect(args.overrides.cc).toEqual(['boss@acme.test']);
    expect(outbox.rows[1]).toMatchObject({ cc: ['boss@acme.test'], recipient: 'buyer@acme.test' });
  });

  it('still answers the very same changed email sent twice with the first', async () => {
    const { send, mail } = setup();
    await send({ compose: { message: 'Hello' } });
    const again = await send({ compose: { message: 'Hello' } });
    expect(again).toMatchObject({ sent: true, message: 'This email was already sent.' });
    expect(mail.sendInvoiceCreated).toHaveBeenCalledTimes(1);
  });

  it('leaves out a copy that bounced before, and still sends to the others', async () => {
    const { send, mail } = setup({ suppressed: ['bad@acme.test'] });
    await send({ compose: { cc: ['bad@acme.test', 'ok@acme.test'], bcc: ['bad@acme.test'] } });
    const args = mail.sendInvoiceCreated.mock.calls[0][0];
    expect(args.overrides.cc).toEqual(['ok@acme.test']);
    expect(args.overrides.bcc).toBeUndefined();
  });

  it('refuses to send to an address that bounced before, saying so', async () => {
    const { send, mail } = setup({ suppressed: ['buyer@acme.test'] });
    await expect(send()).rejects.toThrow(/no longer receives email/);
    expect(mail.sendInvoiceCreated).not.toHaveBeenCalled();
  });

  it('shows the email as a draft: addresses to pick from, who it is sent as, nothing recorded or sent', async () => {
    const { send, mail, outbox, documentPdf } = setup({ suppressed: ['bad@acme.test'] });
    const result = await send({
      draft: true,
      party: { customerId: '55555555-5555-4555-8555-555555555555' },
      compose: { message: 'Hi', cc: ['bad@acme.test'] },
    });
    expect(result).toMatchObject({ sent: false, queued: false, emailStatus: 'draft' });
    expect(result.draft).toMatchObject({
      to: 'buyer@acme.test',
      cc: ['bad@acme.test'],
      suggestions: ['buyer@acme.test', 'accounts@acme.test'],
      sender: { mode: 'relay', label: 'Acme via SoftdigitIMS', replyTo: 'shop@acme.test' },
      documentNumber: 'INV-1',
    });
    expect(result.draft?.warnings.join(' ')).toMatch(/bad@acme.test no longer receives email/);
    expect(result.draft?.text).toMatch(/^Hi\n\n/);
    expect(outbox.rows).toHaveLength(0);
    expect(mail.sendInvoiceCreated).not.toHaveBeenCalled();
    expect(documentPdf.renderInvoicePdfByIdWithRetry).not.toHaveBeenCalled();
  });

  it('shows a draft with an empty To when the record has no address, and offers its contacts', async () => {
    const { send, mail, outbox } = setup();
    const result = await send({ recipient: '', draft: true, party: { customerId: '55555555-5555-4555-8555-555555555555' } });
    expect(result).toMatchObject({ sent: false, emailStatus: 'draft', to: '' });
    expect(result.draft?.to).toBe('');
    expect(result.draft?.suggestions).toEqual(['buyer@acme.test', 'accounts@acme.test']);
    expect(result.draft?.warnings.join(' ')).toMatch(/No email address is saved on the record.*Choose one of its contacts/);
    expect(outbox.rows).toHaveLength(0);
    expect(mail.sendInvoiceCreated).not.toHaveBeenCalled();
  });

  it('asks for an address to be typed when the record and its contacts have none', async () => {
    const { send, prisma } = setup();
    prisma.customer.findFirst.mockResolvedValue({ email: null });
    prisma.partyContact.findMany.mockResolvedValue([]);
    const result = await send({ recipient: '', draft: true, party: { customerId: '55555555-5555-4555-8555-555555555555' } });
    expect(result.draft).toMatchObject({ to: '', suggestions: [] });
    expect(result.draft?.warnings.join(' ')).toMatch(/Type the address to send this to.*not saved/);
  });

  it('sends to the address typed for a record that has none, and reports that address', async () => {
    const { send, outbox, mail } = setup();
    const result = await send({ recipient: '', compose: { to: 'Typed@Acme.test' } });
    expect(result).toMatchObject({ sent: true, to: 'typed@acme.test' });
    expect(outbox.rows[0]).toMatchObject({ recipient: 'typed@acme.test', status: DocumentEmailStatus.SENT });
    expect(mail.sendInvoiceCreated.mock.calls[0][0].to).toBe('typed@acme.test');
  });

  it('refuses to send to nobody when no address was typed', async () => {
    const { send, outbox, mail } = setup();
    await expect(send({ recipient: '', compose: { subject: 'Hello' } })).rejects.toThrow(/Enter who this email should go to/);
    expect(outbox.rows).toHaveLength(0);
    expect(mail.sendInvoiceCreated).not.toHaveBeenCalled();
  });

  it('warns in the draft when the workspace has no sender at all', async () => {
    const { send, mail } = setup();
    mail.describeBusinessSender.mockResolvedValue(null);
    const result = await send({ draft: true });
    expect(result.draft?.warnings.join(' ')).toMatch(/No sender is set up/);
    expect(result.draft?.sender.label).toBe('No sender set up');
  });
});

describe('DocumentEmailService: a document made while the request runs (a credit note, a statement)', () => {
  const pdf = () => jest.fn().mockResolvedValue({ buffer: Buffer.from('pdf'), filename: 'CN-1.pdf' });
  const args = (over: Record<string, unknown> = {}) => ({
    entityType: 'credit-note',
    entityId: INVOICE,
    documentNumber: 'CN-1',
    templateId: 'credit_note_customer',
    companyId: COMPANY,
    shopId: '44444444-4444-4444-8444-444444444444',
    recipient: 'Buyer@Acme.test',
    prepared: { subject: 'Credit note CN-1', text: 'Body', html: '<p>Body</p>' },
    fromName: 'Acme',
    trigger: DocumentEmailTrigger.MANUAL,
    pdf: pdf(),
    ...over,
  });
  const sent = () => ({ messageId: '<cn@x>', providerMessageId: 'ses-cn', sentVia: 'relay' });

  it('sends it with its PDF attached, from the business, and logs it', async () => {
    const { service, mail, outbox } = setup();
    mail.sendTenantMail.mockResolvedValue(sent());
    const result = await service.sendRenderedDocument(user, args());
    expect(result).toMatchObject({ sent: true, pdfAttached: true, attachment: 'CN-1.pdf', sentVia: 'relay', to: 'buyer@acme.test' });
    expect(mail.sendTenantMail).toHaveBeenCalledWith(COMPANY, expect.objectContaining({ to: 'buyer@acme.test', subject: 'Credit note CN-1', fromName: 'Acme', attachments: [expect.objectContaining({ filename: 'CN-1.pdf' })] }), { outboxLogged: true });
    expect(outbox.rows[0]).toMatchObject({ entityType: 'credit-note', entityId: INVOICE, status: DocumentEmailStatus.SENT, recipient: 'buyer@acme.test' });
  });

  it('notes on the document who it went to', async () => {
    const { service, mail, audit } = setup();
    mail.sendTenantMail.mockResolvedValue(sent());
    await service.sendRenderedDocument(user, args());
    expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ entityType: 'CREDIT_NOTE', entityId: INVOICE }));
  });

  it('answers the same manual send again within a minute with the first, and makes no second PDF', async () => {
    const { service, mail } = setup();
    mail.sendTenantMail.mockResolvedValue(sent());
    const file = pdf();
    await service.sendRenderedDocument(user, args({ pdf: file }));
    const again = await service.sendRenderedDocument(user, args({ pdf: file }));
    expect(again).toMatchObject({ sent: true, message: 'This email was already sent.' });
    expect(mail.sendTenantMail).toHaveBeenCalledTimes(1);
    expect(file).toHaveBeenCalledTimes(1);
  });

  it('is a different send when the person adds a note, and the note goes above the standard email', async () => {
    const { service, mail } = setup();
    mail.sendTenantMail.mockResolvedValue(sent());
    await service.sendRenderedDocument(user, args());
    await service.sendRenderedDocument(user, args({ compose: { message: 'Please confirm.', cc: ['boss@acme.test'] } }));
    expect(mail.sendTenantMail).toHaveBeenCalledTimes(2);
    expect(mail.sendTenantMail.mock.calls[1][1]).toMatchObject({ cc: ['boss@acme.test'] });
    expect(mail.sendTenantMail.mock.calls[1][1].text).toMatch(/^Please confirm./);
  });

  it('shows it as a draft without making the PDF, sending or recording anything', async () => {
    const { service, mail, outbox } = setup();
    const file = pdf();
    const result = await service.sendRenderedDocument(user, args({ pdf: file, draft: true, party: { customerId: '55555555-5555-4555-8555-555555555555' } }));
    expect(result).toMatchObject({ emailStatus: 'draft', sent: false });
    expect(result.draft).toMatchObject({ to: 'buyer@acme.test', subject: 'Credit note CN-1', documentNumber: 'CN-1' });
    expect(file).not.toHaveBeenCalled();
    expect(mail.sendTenantMail).not.toHaveBeenCalled();
    expect(outbox.rows).toHaveLength(0);
  });

  it('refuses an address that bounced before without making the PDF', async () => {
    const { service, mail } = setup({ suppressed: ['buyer@acme.test'] });
    const file = pdf();
    await expect(service.sendRenderedDocument(user, args({ pdf: file }))).rejects.toThrow(/no longer receives email from your workspace/);
    expect(file).not.toHaveBeenCalled();
    expect(mail.sendTenantMail).not.toHaveBeenCalled();
  });

  it('tells the person why when the workspace may not send, and notes the failure', async () => {
    const { service, mail, outbox, audit } = setup();
    mail.sendTenantMail.mockRejectedValue(new MailRefusedError('NO_SENDER', 'Configure and verify a sender email.'));
    await expect(service.sendRenderedDocument(user, args())).rejects.toThrow('Configure and verify a sender email.');
    expect(outbox.rows[0]).toMatchObject({ status: DocumentEmailStatus.FAILED, failureCode: 'NO_SENDER' });
    expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ newValues: expect.objectContaining({ status: 'failed' }) }));
  });
});
