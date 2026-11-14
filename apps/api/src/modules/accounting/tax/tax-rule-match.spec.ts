import { GstSupplyType } from '@prisma/client';
import { matchHsn, pickRule, supplyBetween } from './tax-rule-match';

const rule = (over: Partial<Parameters<typeof pickRule>[0][number]> & { id: string }) => ({
  priority: 100,
  supply: 'ANY',
  partyRegistered: 'ANY',
  gstRegistrationId: null,
  partyStateCode: null,
  isActive: true,
  createdAt: new Date('2026-11-01T00:00:00Z'),
  ...over,
});
const ctx = { supply: GstSupplyType.INTRA_STATE, partyRegistered: true, registrationId: 'reg-ka', partyStateCode: '29' };

describe('tax rules', () => {
  it('works out the supply from the two states', () => {
    expect(supplyBetween('29', '29')).toBe(GstSupplyType.INTRA_STATE);
    expect(supplyBetween('29', '33')).toBe(GstSupplyType.INTER_STATE);
    expect(supplyBetween('29', null)).toBe(GstSupplyType.INTRA_STATE);
    expect(supplyBetween(null, '33')).toBe(GstSupplyType.INTRA_STATE);
  });

  it('picks the lowest priority rule whose conditions all match', () => {
    const rules = [
      rule({ id: 'in', priority: 10, supply: 'INTRA_STATE' }),
      rule({ id: 'out', priority: 20, supply: 'INTER_STATE' }),
      rule({ id: 'b2c', priority: 5, supply: 'INTRA_STATE', partyRegistered: 'UNREGISTERED' }),
      rule({ id: 'tn-only', priority: 1, partyStateCode: '33' }),
      rule({ id: 'other-reg', priority: 2, gstRegistrationId: 'reg-tn' }),
      rule({ id: 'off', priority: 0, isActive: false }),
    ];
    expect(pickRule(rules, ctx)?.id).toBe('in');
    expect(pickRule(rules, { ...ctx, partyRegistered: false })?.id).toBe('b2c');
    expect(pickRule(rules, { ...ctx, supply: GstSupplyType.INTER_STATE, partyStateCode: '27' })?.id).toBe('out');
    expect(pickRule(rules, { ...ctx, supply: GstSupplyType.INTER_STATE, partyStateCode: '33' })?.id).toBe('tn-only');
    expect(pickRule(rules, { ...ctx, registrationId: 'reg-tn' })?.id).toBe('other-reg');
    expect(pickRule([rule({ id: 'x', supply: 'INTER_STATE' })], ctx)).toBeNull();
  });

  it('breaks a priority tie by age', () => {
    const older = rule({ id: 'older', createdAt: new Date('2026-01-01T00:00:00Z') });
    const newer = rule({ id: 'newer', createdAt: new Date('2026-06-01T00:00:00Z') });
    expect(pickRule([newer, older], ctx)?.id).toBe('older');
  });

  it('finds the HSN entry for a code, exact or by the longest prefix', () => {
    const entries = [{ code: '6109' }, { code: '61091000' }, { code: '7113' }, { code: '61' }];
    expect(matchHsn(entries, '61091000')?.code).toBe('61091000');
    expect(matchHsn(entries, '61099090')?.code).toBe('6109');
    expect(matchHsn(entries, '71131910')?.code).toBe('7113');
    expect(matchHsn(entries, '6110')).toBeNull();
    expect(matchHsn(entries, '')).toBeNull();
  });
});
