import { validatePayload } from '../../common/event-platform/schema-registry';
import { lookupEvent } from '../../common/event-platform/event-ownership';
import { ExpiryScanProcessor } from './expiry-scan.processor';

describe('ExpiryScanProcessor', () => {
  it('names the product of an expired lot in its event', async () => {
    const lot = { id: '11111111-1111-4111-8111-111111111111', productId: '22222222-2222-4222-8222-222222222222', product: { description: 'Coconut oil' } };
    const tx = { inventoryLotAlert: { upsert: jest.fn() } };
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValue([{ company_id: 'co' }]),
      $transaction: jest.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
      inventoryLot: { findMany: jest.fn().mockResolvedValueOnce([lot]).mockResolvedValue([]), update: jest.fn() },
    };
    const outbox = { emit: jest.fn() };
    const processor = new ExpiryScanProcessor(prisma as never, outbox as never, { executeAllRules: jest.fn() } as never);
    await processor.process({} as never);

    expect(outbox.emit).toHaveBeenCalledWith(tx, expect.objectContaining({ eventType: 'inventory-lot.expired', payload: { lotId: lot.id, productId: lot.productId, productName: 'Coconut oil', threshold: 0 } }));
    // An event queued before the product was named still passes the contract.
    const contract = lookupEvent('inventory-lot.expired', 1)!;
    expect(validatePayload(contract.payloadSchema, { lotId: lot.id, threshold: 0 })).toEqual([]);
  });
});
