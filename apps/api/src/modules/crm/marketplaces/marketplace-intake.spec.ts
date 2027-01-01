import type { Enquiry } from './connector';
import { MarketplaceIntake, markOf, typedEnquiry } from './marketplace-intake.service';
import { INDIAMART } from './indiamart';

const enquiry = (more: Partial<Enquiry> = {}): Enquiry => ({ id: '1', at: new Date('2027-01-02T05:00:00Z'), name: 'Asha', phone: '+919811100022', email: null, city: 'Noida', product: 'Bottles', category: null, message: 'Need 20', more: [], ...more });
const now = new Date('2027-01-02T06:00:00Z');

describe('the common entrance of marketplaces', () => {
  it('makes one shape of every enquiry', () => {
    expect(typedEnquiry(INDIAMART, enquiry(), now)).toMatchObject({ name: 'Asha', marketplace: 'indiamart', product: 'Bottles', productGroup: 'Bottles', askedAt: '2027-01-02T05:00:00.000Z', ticks: [], campaign: null, answers: [{ question: 'Product asked for', answer: 'Bottles' }] });
    expect(typedEnquiry(INDIAMART, enquiry({ name: null, phone: null, category: 'Water bottles', at: new Date('2027-01-03T00:00:00Z') }), now)).toMatchObject({ name: 'IndiaMART buyer', productGroup: 'Water bottles', askedAt: null });
  });

  it('knows an enquiry again by its number, or by what it says', () => {
    expect(markOf(enquiry({ message: 'other' }), now)).toBe(markOf(enquiry(), now));
    expect(markOf(enquiry({ id: '2' }), now)).not.toBe(markOf(enquiry(), now));
    const unnumbered = enquiry({ id: null });
    expect(markOf(unnumbered, new Date('2027-01-05T00:00:00Z'))).toBe(markOf(unnumbered, now));
    expect(markOf(enquiry({ id: null, message: 'Need 30' }), now)).not.toBe(markOf(unnumbered, now));
  });

  it('takes the oldest new ones first, no more than asked, and wakes the queue once', async () => {
    const all = [enquiry({ id: '3', at: new Date('2027-01-02T05:30:00Z') }), enquiry({ id: '2', at: new Date('2027-01-02T05:20:00Z') }), enquiry({ id: '1', at: new Date('2027-01-02T05:10:00Z') }), enquiry({ id: '0' }), enquiry({ id: '2' })];
    const kept: string[] = [];
    const prisma = { crmMarketplaceEnquiry: { findMany: async () => [{ mark: markOf(all[3]!, now) }] } };
    const intake = { keep: jest.fn(async ({ externalId }: { externalId: string }) => { kept.push(externalId); return true; }), wake: jest.fn() };
    const service = new MarketplaceIntake(prisma as never, intake as never);
    const connection = { id: 'c', companyId: 'co', shopId: 's', marketplace: 'indiamart' } as never;
    expect(await service.take(connection, INDIAMART, all.slice(0, 4), 2, now)).toEqual({ taken: 2, all: false });
    expect(kept).toEqual([markOf(all[2]!, now), markOf(all[1]!, now)]);
    expect(intake.wake).toHaveBeenCalledTimes(1);
  });
});
