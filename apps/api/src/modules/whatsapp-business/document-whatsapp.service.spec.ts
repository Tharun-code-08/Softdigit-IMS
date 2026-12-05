import { Prisma } from '@prisma/client';
import { MAX_SEND_ATTEMPTS, SEND_RETRY_BASE_MS, TEMPLATE_WAIT_MS } from './document-whatsapp.constants';
import { DocumentWhatsAppService, isRetryableMetaError, whatsAppRecipient } from './document-whatsapp.service';
import { MetaGraphError } from './meta-graph.client';

const COMPANY = '11111111-1111-4111-8111-111111111111';
const creds = { companyId: COMPANY, wabaId: '1000001', phoneNumberId: '2000002', accessToken: 'token' };
const facts = {
  companyId: COMPANY,
  customerId: 'cust-1',
  customerName: 'Ravi',
  phone: '98765 43210',
  documentNumber: 'RCPT-0311',
  businessName: 'Ram Stores',
  amount: '₹2,500.00',
  invoiceNumber: 'INV-1042',
  blocked: null as string | null,
};

function setup() {
  const rows = new Map<string, Record<string, unknown>>();
  const prisma = {
    documentWhatsAppOutbox: {
      create: jest.fn(({ data }) => {
        const row = { id: 'out-1', attempts: 0, ...data };
        rows.set(row.id, row);
        return Promise.resolve(row);
      }),
      findUnique: jest.fn(({ where }) => Promise.resolve(rows.get(where.id) ?? null)),
      update: jest.fn(({ where, data }) => {
        const row = { ...rows.get(where.id), ...data };
        rows.set(where.id, row);
        return Promise.resolve(row);
      }),
    },
    customerContactChannel: { findUnique: jest.fn().mockResolvedValue(null) },
  };
  const business = { credentialsFor: jest.fn().mockResolvedValue(creds) };
  const templates = { ensure: jest.fn().mockResolvedValue({ name: 'softdigit_payment_receipt_v1', language: 'en', status: 'APPROVED', rejectedReason: null }) };
  const graph = {
    uploadMedia: jest.fn().mockResolvedValue('media-1'),
    sendTemplate: jest.fn().mockResolvedValue('wamid.1'),
  };
  const documentPdf = { renderPaymentReceiptPdfByIdWithRetry: jest.fn().mockResolvedValue({ buffer: Buffer.from('%PDF'), filename: 'RCPT-0311.pdf' }) };
  const queue = { add: jest.fn().mockResolvedValue(undefined) };
  const service = new DocumentWhatsAppService(prisma as never, business as never, templates as never, graph as never, documentPdf as never, queue as never);
  jest.spyOn(service, 'loadFacts').mockResolvedValue({ ...facts });
  return { service, prisma, business, templates, graph, documentPdf, queue, rows };
}

describe('whatsAppRecipient', () => {
  it('turns Indian mobile numbers into digits Meta takes, and refuses the rest', () => {
    expect(whatsAppRecipient('98765 43210')).toBe('919876543210');
    expect(whatsAppRecipient('+91 98765-43210')).toBe('919876543210');
    expect(whatsAppRecipient('044 2345 6789')).toBeNull();
    expect(whatsAppRecipient(null)).toBeNull();
  });
});

describe('isRetryableMetaError', () => {
  it('retries rate limits and outages, not refusals', () => {
    expect(isRetryableMetaError(new MetaGraphError('down', 503))).toBe(true);
    expect(isRetryableMetaError(new MetaGraphError('rate', 400, 130429))).toBe(true);
    expect(isRetryableMetaError(new MetaGraphError('not on WhatsApp', 400, 131026))).toBe(false);
    expect(isRetryableMetaError(new Error('PDF failed'))).toBe(true);
  });
});

describe('DocumentWhatsAppService.queueAuto', () => {
  it('queues a chosen document for the customer’s number', async () => {
    const { service, prisma, queue } = setup();
    await service.queueAuto('user-1', 'payment', 'pay-1');
    expect(prisma.documentWhatsAppOutbox.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ entityType: 'payment', entityId: 'pay-1', recipient: '919876543210', status: 'QUEUED', trigger: 'AUTO' }),
    });
    expect(queue.add).toHaveBeenCalledWith('send', { outboxId: 'out-1' }, expect.objectContaining({ delay: 0 }));
  });

  it('does nothing when the workspace does not send this kind', async () => {
    const { service, business, prisma } = setup();
    business.credentialsFor.mockResolvedValue(null);
    await service.queueAuto('user-1', 'payment', 'pay-1');
    expect(prisma.documentWhatsAppOutbox.create).not.toHaveBeenCalled();
  });

  it('records a skip for a customer without a mobile number, or who opted out', async () => {
    const noPhone = setup();
    jest.spyOn(noPhone.service, 'loadFacts').mockResolvedValue({ ...facts, phone: null });
    await noPhone.service.queueAuto('user-1', 'payment', 'pay-1');
    expect(noPhone.prisma.documentWhatsAppOutbox.create.mock.calls[0][0].data).toMatchObject({ status: 'SKIPPED' });
    expect(noPhone.queue.add).not.toHaveBeenCalled();

    const optedOut = setup();
    optedOut.prisma.customerContactChannel.findUnique.mockResolvedValue({ consentState: 'OPTED_OUT' });
    await optedOut.service.queueAuto('user-1', 'payment', 'pay-1');
    expect(optedOut.prisma.documentWhatsAppOutbox.create.mock.calls[0][0].data).toMatchObject({ status: 'SKIPPED' });
  });

  it('sends a document automatically only once', async () => {
    const { service, prisma, queue } = setup();
    prisma.documentWhatsAppOutbox.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' }));
    await expect(service.queueAuto('user-1', 'payment', 'pay-1')).resolves.toBeUndefined();
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('never throws into the document flow', async () => {
    const { service } = setup();
    jest.spyOn(service, 'loadFacts').mockRejectedValue(new Error('database down'));
    await expect(service.queueAuto('user-1', 'payment', 'pay-1')).resolves.toBeUndefined();
  });

  it('does not queue a voided document', async () => {
    const { service, prisma } = setup();
    jest.spyOn(service, 'loadFacts').mockResolvedValue({ ...facts, blocked: 'The invoice was voided.' });
    await service.queueAuto('user-1', 'invoice', 'inv-1');
    expect(prisma.documentWhatsAppOutbox.create).not.toHaveBeenCalled();
  });
});

describe('DocumentWhatsAppService.process', () => {
  async function queued(s: ReturnType<typeof setup>) {
    await s.service.queueAuto('user-1', 'payment', 'pay-1');
    s.queue.add.mockClear();
  }

  it('renders the PDF, uploads it and sends the approved template', async () => {
    const s = setup();
    await queued(s);
    await s.service.process({ outboxId: 'out-1' });
    expect(s.graph.uploadMedia).toHaveBeenCalledWith('2000002', 'token', Buffer.from('%PDF'), 'RCPT-0311.pdf', 'application/pdf');
    const [, , to, name, language, components] = s.graph.sendTemplate.mock.calls[0];
    expect({ to, name, language }).toEqual({ to: '919876543210', name: 'softdigit_payment_receipt_v1', language: 'en' });
    expect(components[0].parameters[0].document).toEqual({ id: 'media-1', filename: 'RCPT-0311.pdf' });
    expect(components[1].parameters.map((p: { text: string }) => p.text)).toEqual(['Ravi', '₹2,500.00', 'INV-1042', 'RCPT-0311', 'Ram Stores']);
    expect(s.rows.get('out-1')).toMatchObject({ status: 'SENT', providerMessageId: 'wamid.1', lastError: null });
  });

  it('waits while Meta reviews the template', async () => {
    const s = setup();
    await queued(s);
    s.templates.ensure.mockResolvedValue({ name: 'x', language: 'en', status: 'PENDING', rejectedReason: null });
    await s.service.process({ outboxId: 'out-1' });
    expect(s.graph.sendTemplate).not.toHaveBeenCalled();
    expect(s.queue.add).toHaveBeenCalledWith('send', { outboxId: 'out-1', templateWaits: 1 }, expect.objectContaining({ delay: TEMPLATE_WAIT_MS }));
    expect(s.rows.get('out-1')).toMatchObject({ status: 'QUEUED' });
  });

  it('fails when Meta rejected the template', async () => {
    const s = setup();
    await queued(s);
    s.templates.ensure.mockResolvedValue({ name: 'x', language: 'en', status: 'REJECTED', rejectedReason: 'INVALID_FORMAT' });
    await s.service.process({ outboxId: 'out-1' });
    expect(s.rows.get('out-1')).toMatchObject({ status: 'FAILED' });
    expect(String(s.rows.get('out-1')?.lastError)).toContain('INVALID_FORMAT');
  });

  it('retries a passing Meta problem, then gives up', async () => {
    const s = setup();
    await queued(s);
    s.graph.sendTemplate.mockRejectedValue(new MetaGraphError('Service unavailable', 503));
    await s.service.process({ outboxId: 'out-1' });
    expect(s.queue.add).toHaveBeenCalledWith('send', { outboxId: 'out-1' }, expect.objectContaining({ delay: SEND_RETRY_BASE_MS }));
    s.rows.set('out-1', { ...s.rows.get('out-1'), attempts: MAX_SEND_ATTEMPTS - 1 });
    await s.service.process({ outboxId: 'out-1' });
    expect(s.rows.get('out-1')).toMatchObject({ status: 'FAILED', lastError: 'Service unavailable' });
  });

  it('fails at once when Meta refuses the recipient', async () => {
    const s = setup();
    await queued(s);
    s.graph.sendTemplate.mockRejectedValue(new MetaGraphError('Message undeliverable', 400, 131026));
    await s.service.process({ outboxId: 'out-1' });
    expect(s.rows.get('out-1')).toMatchObject({ status: 'FAILED' });
    expect(s.queue.add).not.toHaveBeenCalled();
  });

  it('skips a document whose WhatsApp was disconnected before sending', async () => {
    const s = setup();
    await queued(s);
    s.business.credentialsFor.mockResolvedValue(null);
    await s.service.process({ outboxId: 'out-1' });
    expect(s.rows.get('out-1')).toMatchObject({ status: 'SKIPPED' });
    expect(s.graph.uploadMedia).not.toHaveBeenCalled();
  });
});
