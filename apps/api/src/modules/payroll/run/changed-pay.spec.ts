import { whenChanged } from './changed-pay';

const on = (day: number) => new Date(Date.UTC(2027, 0, day, 6, 30));
const entry = (createdAt: Date, more: { endedAt?: Date; voidedAt?: Date } = {}) => ({ createdAt, endedAt: null, voidedAt: null, ...more });
const [LAST, OWN] = [on(5), on(20)];

describe('pay that was changed', () => {
  it('since the last payslip is named, whether it was typed, ended or taken back', () => {
    const draft = { last: LAST, own: null };
    for (const changed of [entry(on(6)), entry(on(1), { endedAt: on(6) }), entry(on(1), { voidedAt: on(6) })]) expect(whenChanged([changed], draft)).toEqual({ since: true, afterReview: false });
    expect(whenChanged([entry(on(1)), entry(LAST)], draft)).toEqual({ since: false, afterReview: false });
  });

  it('after the review of the run is named apart, because it is not in its numbers', () => {
    const inReview = { last: LAST, own: OWN };
    expect(whenChanged([entry(on(21))], inReview)).toEqual({ since: false, afterReview: true });
    expect(whenChanged([entry(OWN)], inReview)).toEqual({ since: true, afterReview: false });
    // Changed before it, and once more after it.
    expect(whenChanged([entry(on(6), { voidedAt: on(21) }), entry(on(21))], inReview)).toEqual({ since: true, afterReview: true });
  });

  it('of somebody without a payslip before is only named after the review', () => {
    expect(whenChanged([entry(on(6))], { last: null, own: null })).toEqual({ since: false, afterReview: false });
    expect(whenChanged([entry(on(6)), entry(on(21))], { last: null, own: OWN })).toEqual({ since: false, afterReview: true });
  });
});
