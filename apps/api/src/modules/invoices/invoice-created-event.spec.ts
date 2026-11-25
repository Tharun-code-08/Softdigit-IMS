import { Prisma } from '@prisma/client';
import { lookupEvent } from '../../common/event-platform/event-ownership';
import { validatePayload } from '../../common/event-platform/schema-registry';
import { WEBHOOK_EVENT_TYPES } from '../api-access/webhooks/webhook-events';
import { invoiceCreatedEvent } from './invoice-created-event';

describe('invoiceCreatedEvent', () => {
  const invoice = {
    id: '11111111-1111-4111-8111-111111111111',
    invoiceNumber: 'INV-0001',
    kind: 'INVOICE',
    customerId: '22222222-2222-4222-8222-222222222222',
    shopId: '33333333-3333-4333-8333-333333333333',
    invoiceDate: new Date('2026-11-25T00:00:00Z'),
    dueDate: null,
    totalValue: new Prisma.Decimal('1180.50'),
    currency: 'INR',
    status: 'ISSUED',
  };

  it('builds a registered payload for webhooks', () => {
    const event = invoiceCreatedEvent(invoice, 'co', 'POS');
    expect(event).toMatchObject({ eventType: 'invoice.created', eventVersion: 1, aggregateId: invoice.id, companyId: 'co' });
    expect(event.payload).toEqual({ invoiceId: invoice.id, invoiceNumber: 'INV-0001', kind: 'INVOICE', source: 'POS', status: 'ISSUED', customerId: invoice.customerId, shopId: invoice.shopId, invoiceDate: '2026-11-25', totalValue: 1180.5, currency: 'INR' });
    expect(validatePayload(lookupEvent('invoice.created', 1)!.payloadSchema, event.payload)).toEqual([]);
    expect(lookupEvent('invoice.created', 1)!.consumers).toContain('tenant-webhooks');
    expect(WEBHOOK_EVENT_TYPES.has('invoice.created')).toBe(true);
  });

  it('carries the due date when there is one', () => {
    expect(invoiceCreatedEvent({ ...invoice, dueDate: new Date('2026-12-25T00:00:00Z') }, 'co', 'INVOICE').payload).toMatchObject({ dueDate: '2026-12-25', source: 'INVOICE' });
  });
});
