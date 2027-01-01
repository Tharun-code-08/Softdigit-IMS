import { BadRequestException } from '@nestjs/common';
import { EwayBillStatus } from '@prisma/client';
import { EwayBillsService } from './eway-bills.service';

describe('EwayBillsService.generate (record portal EWB number)', () => {
  const user = { id: 'u1', shopId: 'shop-1', companyId: 'c1', role: 'OWNER', permissions: ['*'] } as any;
  const draft = {
    id: 'b1',
    status: EwayBillStatus.DRAFT,
    distanceKm: 450,
    shopId: 'shop-1',
  };

  function setup(updatedCount = 1) {
    const prisma = {
      ewayBill: {
        findFirst: jest.fn().mockResolvedValue(null),
        updateMany: jest.fn().mockResolvedValue({ count: updatedCount }),
        findUnique: jest.fn().mockResolvedValue({ ...draft, status: EwayBillStatus.GENERATED }),
      },
    } as any;
    const service = new EwayBillsService(prisma);
    jest.spyOn(service, 'get').mockResolvedValue(draft as any);
    jest.spyOn(service as any, 'validateForGeneration').mockReturnValue(undefined);
    return { service, prisma };
  }

  it('stores the portal-issued number and validity with a DRAFT-only guard', async () => {
    const { service, prisma } = setup();
    await service.generate(user, 'b1', {
      ewayBillNumber: '331009876543',
      validUpto: '2026-10-25T23:59:00.000Z',
      generatedAt: '2026-10-22T10:00:00.000Z',
    });
    const call = prisma.ewayBill.updateMany.mock.calls[0][0];
    expect(call.where).toEqual(expect.objectContaining({ id: 'b1', status: EwayBillStatus.DRAFT }));
    expect(call.data).toEqual(
      expect.objectContaining({
        status: EwayBillStatus.GENERATED,
        ewayBillNumber: '331009876543',
        validUpto: new Date('2026-10-25T23:59:00.000Z'),
        generatedAt: new Date('2026-10-22T10:00:00.000Z'),
      }),
    );
  });

  it('falls back to 1 day per 200 km from the generation time when no validity is given', async () => {
    const { service, prisma } = setup();
    await service.generate(user, 'b1', { ewayBillNumber: '331009876543', generatedAt: '2026-10-22T10:00:00.000Z' });
    expect(prisma.ewayBill.updateMany.mock.calls[0][0].data.validUpto).toEqual(new Date('2026-10-25T10:00:00.000Z'));
  });

  it('refuses a number already recorded on another bill', async () => {
    const { service, prisma } = setup();
    prisma.ewayBill.findFirst.mockResolvedValue({ id: 'other' });
    await expect(service.generate(user, 'b1', { ewayBillNumber: '331009876543' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(prisma.ewayBill.updateMany).not.toHaveBeenCalled();
  });

  it('reports a concurrent generate instead of overwriting the number', async () => {
    const { service } = setup(0);
    await expect(service.generate(user, 'b1', { ewayBillNumber: '331009876543' })).rejects.toThrow(
      'already been generated',
    );
  });
});

describe('the shops that an e-way bill is looked for in', () => {
  const bills = [{ id: 'main-1', shopId: 'main' }, { id: 'town-1', shopId: 'town' }, { id: 'far-1', shopId: 'far' }].map((bill) => ({ ...bill, status: EwayBillStatus.DRAFT, distanceKm: 100 }));
  type Where = { id?: string | { not: string }; shopId?: string | { in: string[] }; ewayBillNumber?: string };
  const holds = ({ shopId }: Where, bill: { shopId: string }) => (typeof shopId === 'string' ? shopId === bill.shopId : Boolean(shopId?.in.includes(bill.shopId)));

  function service() {
    const ewayBill = {
      findFirst: jest.fn(async ({ where }: { where: Where }) => (where.ewayBillNumber ? null : (bills.find((bill) => bill.id === where.id && holds(where, bill)) ?? null))),
      findMany: jest.fn(async ({ where }: { where: Where }) => bills.filter((bill) => holds(where, bill))),
      findUnique: jest.fn(async ({ where }: { where: Where }) => bills.find((bill) => bill.id === where.id)),
      updateMany: jest.fn(async ({ where }: { where: Where }) => ({ count: bills.filter((bill) => bill.id === where.id && holds(where, bill)).length })),
      update: jest.fn(async ({ where }: { where: Where }) => ({ id: where.id })),
    };
    const made = new EwayBillsService({ ewayBill } as any);
    jest.spyOn(made as any, 'validateForGeneration').mockReturnValue(undefined);
    return { service: made, ewayBill };
  }
  const person = (more: object) => ({ id: 'u1', companyId: 'c1', shopId: 'main', tenantShopIds: ['main', 'town', 'far'], permissions: [], ...more }) as any;
  const owner = person({ role: 'OWNER' });
  const clerk = person({ role: 'WAREHOUSE_STAFF', accessibleShopIds: ['main', 'town'] });
  const found = async (user: any) => Promise.all(['main-1', 'town-1', 'far-1'].map((id) => service().service.get(user, id).then(() => id, () => null)));

  it('are all those of the company for somebody of the whole company, whatever the shop of the request', async () => {
    expect(await found(owner)).toEqual(['main-1', 'town-1', 'far-1']);
  });

  it('are those that somebody bound to shops may act in, and no others', async () => {
    expect(await found(clerk)).toEqual(['main-1', 'town-1', null]);
    expect(await found(person({ role: 'WAREHOUSE_STAFF' }))).toEqual(['main-1', null, null]);
    expect(await found(person({ role: 'WAREHOUSE_STAFF', shopId: null, accessibleShopIds: [] }))).toEqual([null, null, null]);
    // A shop where their role does not allow what the route asks for is out.
    expect(await found({ ...clerk, shopPermissions: { town: ['product:read'] }, routePermissions: { all: ['shop:read'], any: [] } })).toEqual(['main-1', null, null]);
  });

  it('are none for somebody without a company or a shop', async () => {
    expect(await found(person({ role: 'OWNER', companyId: null, shopId: null, tenantShopIds: [] }))).toEqual([null, null, null]);
  });

  it('are the same for a change as for reading it', async () => {
    const { service: bill, ewayBill } = service();
    await bill.generate(owner, 'town-1', { ewayBillNumber: '331009876543' });
    await bill.cancel(owner, 'town-1', 'Duplicate');
    expect(ewayBill.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'town-1' } }));
    await expect(bill.cancel(clerk, 'far-1', 'Duplicate')).rejects.toThrow('E-way bill not found');
    await expect(bill.generate(clerk, 'far-1', { ewayBillNumber: '331009876543' })).rejects.toThrow('E-way bill not found');
  });

  it('are still the shop of the request for the list', async () => {
    expect(await service().service.list(owner, {})).toEqual([expect.objectContaining({ id: 'main-1' })]);
    expect(await service().service.list(clerk, {})).toHaveLength(2);
  });
});

describe('what an e-way bill still lacks', () => {
  it('is said in the message, with where to set a missing dispatch PIN code', async () => {
    const service = new EwayBillsService({} as any);
    jest.spyOn(service, 'get').mockResolvedValue({ id: 'b1', status: EwayBillStatus.DRAFT, items: [], transportMode: 'ROAD', taxableValue: 0 } as any);
    const refused = await service.generate({ id: 'u1' } as any, 'b1', { ewayBillNumber: '331009876543' }).catch((error: BadRequestException) => error.getResponse() as { message: string; details: string[] });
    expect(refused).toMatchObject({ message: expect.stringContaining('set it on the shop') });
    expect((refused as { details: string[] }).details).toContain('Vehicle number is required for road transport');
  });
});
