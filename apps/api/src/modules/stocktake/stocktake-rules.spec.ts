import { blindForCounter, CANCELLABLE, cannotSendReasons, DEFAULT_THRESHOLDS, flagFor, parseThresholds } from './stocktake-rules';

describe('stock count rules', () => {
  it.each([
    ['a match', 10, 10, 0, false, null],
    ['3 units and 10% or more', 27, 30, 0, false, 'LARGE'],
    ['3 units but under 10%', 97, 100, 0, false, 'NORMAL'],
    ['10% but under 3 units', 8, 10, 0, false, 'NORMAL'],
    ['worth 5,000 at cost', 99, 100, 5000, false, 'LARGE'],
    ['percent of the larger figure', 33, 30, 0, false, 'NORMAL'],
    ['a serial-numbered product', 4, 5, 0, true, 'CRITICAL'],
    ['found where the system shows none', 1, 0, 0, false, 'INVESTIGATE'],
  ])('flags %s', (_name, countedQty, expectedQty, unitCost, serialised, flag) => {
    expect(flagFor({ countedQty, expectedQty, unitCost, serialised })).toBe(flag);
  });

  it('excuses only a phone build that cannot send reasons', () => {
    expect(cannotSendReasons(null, undefined)).toBe(false);
    expect(cannotSendReasons('device', 'onboarding')).toBe(true);
    expect(cannotSendReasons('device', 'onboarding, stocktake-reasons')).toBe(false);
  });

  it('lets every unfinished count be cancelled, old statuses included', () => {
    expect(CANCELLABLE).toEqual(expect.arrayContaining(['DRAFT', 'COUNTING', 'REJECTED', 'PENDING_APPROVAL', 'APPROVED', 'SUBMITTED', 'REVIEW', 'OPEN']));
    expect(CANCELLABLE).not.toContain('POSTED');
  });

  it('keeps the defaults for settings that are missing or broken', () => {
    expect(parseThresholds(null)).toEqual(DEFAULT_THRESHOLDS);
    expect(parseThresholds('not json')).toEqual(DEFAULT_THRESHOLDS);
    expect(parseThresholds('{"largeUnits":5,"largeValue":-1}')).toEqual({ ...DEFAULT_THRESHOLDS, largeUnits: 5 });
  });

  const items = [{ expectedQty: 7, unitCost: 2, countedAt: new Date(), product: { isSerialised: false } }, { expectedQty: 3, countedAt: new Date(), product: { isSerialised: true } }];

  it('hides system figures from everyone but the approver while counting', () => {
    const counting = { status: 'COUNTING', approvalAssigneeId: 'boss', items };
    expect(blindForCounter('counter', counting).items.map((i) => i.expectedQty)).toEqual([null, 3]);
    expect(blindForCounter('boss', counting).items[0]!.expectedQty).toBe(7);
    expect(blindForCounter('counter', { ...counting, status: 'PENDING_APPROVAL' }).items[0]!.expectedQty).toBe(7);
  });
});
