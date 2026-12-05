import { WHATSAPP_DOCUMENT_KIND_KEYS } from './whatsapp-business.constants';
import { cleanParameter, samplePdf, templateCreateRequest, WHATSAPP_DOCUMENT_TEMPLATES } from './whatsapp-templates';
import { WhatsAppTemplatesService } from './whatsapp-templates.service';

describe('document templates', () => {
  it('has a utility template with a PDF header for every document kind', () => {
    for (const kind of WHATSAPP_DOCUMENT_KIND_KEYS) {
      const request = templateCreateRequest(kind, 'handle-1');
      expect(request.category).toBe('UTILITY');
      expect(request.components[0]).toEqual({ type: 'HEADER', format: 'DOCUMENT', example: { header_handle: ['handle-1'] } });
      expect(request.name).toMatch(/^[a-z0-9_]+$/);
    }
  });

  it('gives each body as many example values as placeholders, never starting or ending on one', () => {
    for (const kind of WHATSAPP_DOCUMENT_KIND_KEYS) {
      const def = WHATSAPP_DOCUMENT_TEMPLATES[kind];
      const placeholders = def.body.match(/\{\{\d+\}\}/g) ?? [];
      expect(def.example).toHaveLength(placeholders.length);
      expect(def.values({ customerName: 'a', documentNumber: 'b', businessName: 'c', amount: 'd', invoiceNumber: 'e' })).toHaveLength(placeholders.length);
      expect(def.body.trim().startsWith('{{')).toBe(false);
      expect(def.body.trim().endsWith('}}')).toBe(false);
    }
  });

  it('cleans parameter values the way Meta requires', () => {
    expect(cleanParameter('Ram\nStores')).toBe('Ram Stores');
    expect(cleanParameter('   ')).toBe('-');
    expect(cleanParameter('x'.repeat(300))).toHaveLength(200);
  });

  it('builds a valid one-page sample PDF', () => {
    const pdf = samplePdf().toString('latin1');
    expect(pdf.startsWith('%PDF-1.4')).toBe(true);
    expect(pdf.trim().endsWith('%%EOF')).toBe(true);
    const xref = Number(/startxref\n(\d+)/.exec(pdf)?.[1]);
    expect(pdf.slice(xref, xref + 4)).toBe('xref');
  });
});

describe('WhatsAppTemplatesService.ensure', () => {
  const creds = { companyId: 'c-1', wabaId: 'w-1', phoneNumberId: 'p-1', accessToken: 't' };

  function setup(row: Record<string, unknown> | null = null) {
    const prisma = {
      whatsAppMessageTemplate: {
        findUnique: jest.fn().mockResolvedValue(row),
        upsert: jest.fn(({ create }) => Promise.resolve(create)),
      },
    };
    const graph = {
      findTemplate: jest.fn().mockResolvedValue(null),
      createTemplate: jest.fn().mockResolvedValue({ id: 'tpl-1', status: 'PENDING' }),
      uploadExampleFile: jest.fn().mockResolvedValue('handle-1'),
    };
    return { service: new WhatsAppTemplatesService(prisma as never, graph as never), prisma, graph };
  }

  it('creates a missing template with the sample PDF as its example', async () => {
    const { service, graph } = setup();
    await expect(service.ensure(creds, 'invoice')).resolves.toMatchObject({ name: 'softdigit_invoice_v1', status: 'PENDING' });
    expect(graph.uploadExampleFile).toHaveBeenCalledWith('t', expect.any(Buffer), 'sample-document.pdf', 'application/pdf');
    expect(graph.createTemplate).toHaveBeenCalledWith('w-1', 't', expect.objectContaining({ name: 'softdigit_invoice_v1' }));
  });

  it('reads the status of a template that already exists', async () => {
    const { service, graph } = setup();
    graph.findTemplate.mockResolvedValue({ id: 'tpl-1', name: 'softdigit_invoice_v1', status: 'APPROVED', language: 'en', rejectedReason: 'NONE' });
    await expect(service.ensure(creds, 'invoice')).resolves.toMatchObject({ status: 'APPROVED', rejectedReason: null });
    expect(graph.createTemplate).not.toHaveBeenCalled();
  });

  it('asks Meta nothing once a template is approved', async () => {
    const { service, graph } = setup({ name: 'softdigit_invoice_v1', language: 'en', status: 'APPROVED' });
    await expect(service.ensure(creds, 'invoice')).resolves.toMatchObject({ status: 'APPROVED' });
    expect(graph.findTemplate).not.toHaveBeenCalled();
  });

  it('records a template Meta would not create', async () => {
    const { service, graph } = setup();
    graph.createTemplate.mockRejectedValue(new Error('Template name already in use'));
    await expect(service.ensure(creds, 'invoice')).resolves.toMatchObject({ status: 'FAILED', rejectedReason: 'Template name already in use' });
  });

  it('knows which statuses can never be sent', () => {
    expect(WhatsAppTemplatesService.isRefused({ name: '', language: '', status: 'REJECTED', rejectedReason: null })).toBe(true);
    expect(WhatsAppTemplatesService.isRefused({ name: '', language: '', status: 'PENDING', rejectedReason: null })).toBe(false);
  });
});
