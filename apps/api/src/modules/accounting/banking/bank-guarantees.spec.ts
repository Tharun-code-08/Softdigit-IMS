import { guaranteeState, guaranteeSummary } from './bank-guarantees';

const day = (s: string) => new Date(`${s}T00:00:00.000Z`);
const today = day('2026-11-15');

describe('bank guarantees', () => {
  it('says where an active guarantee stands: active, expiring, in its claim period, expired', () => {
    expect(guaranteeState({ status: 'ACTIVE', expiryDate: day('2027-03-31'), claimExpiryDate: null }, today)).toEqual({ state: 'ACTIVE', daysToExpiry: 136 });
    expect(guaranteeState({ status: 'ACTIVE', expiryDate: day('2026-12-15'), claimExpiryDate: null }, today)).toEqual({ state: 'EXPIRING', daysToExpiry: 30 });
    expect(guaranteeState({ status: 'ACTIVE', expiryDate: day('2026-11-15'), claimExpiryDate: null }, today)).toEqual({ state: 'EXPIRING', daysToExpiry: 0 });
    expect(guaranteeState({ status: 'ACTIVE', expiryDate: day('2026-11-14'), claimExpiryDate: day('2026-12-14') }, today)).toEqual({ state: 'CLAIM_PERIOD', daysToExpiry: -1 });
    expect(guaranteeState({ status: 'ACTIVE', expiryDate: day('2026-10-01'), claimExpiryDate: day('2026-11-14') }, today)).toEqual({ state: 'EXPIRED', daysToExpiry: -45 });
    expect(guaranteeState({ status: 'RELEASED', expiryDate: day('2026-10-01'), claimExpiryDate: null }, today)).toEqual({ state: 'RELEASED', daysToExpiry: null });
  });

  it('sums the active ones by kind, with those expiring soon or lapsed and the margin money', () => {
    expect(
      guaranteeSummary([
        { kind: 'GIVEN', status: 'ACTIVE', amount: '500000', marginMoney: '50000', state: 'ACTIVE' },
        { kind: 'GIVEN', status: 'ACTIVE', amount: '200000.50', marginMoney: '20000', state: 'EXPIRING' },
        { kind: 'GIVEN', status: 'RELEASED', amount: '900000', marginMoney: '90000', state: 'RELEASED' },
        { kind: 'RECEIVED', status: 'ACTIVE', amount: '100000', marginMoney: '0', state: 'CLAIM_PERIOD' },
      ]),
    ).toEqual({
      given: { active: 2, activeAmount: '700000.50', expiring: 1, lapsed: 0, marginMoney: '70000.00' },
      received: { active: 1, activeAmount: '100000.00', expiring: 0, lapsed: 1, marginMoney: '0.00' },
    });
  });
});
