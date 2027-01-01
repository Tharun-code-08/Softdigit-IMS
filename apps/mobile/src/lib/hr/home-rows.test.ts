import { describe, expect, it } from 'vitest';
import type { HrApprovalCounts } from './approval-counts';
import { endedText, everybodyToday, historyPath, homeOf, lateRows, lookCount, needsYou, shopName, shopRows, shopText, SUMMARY, toDoRows, todayTiles } from './home-rows';
import type { HrHome, HrToday, NameList, OwnerHome, TodayCounts } from './home-types';

const nobody: NameList = { count: 0, people: [] };
const home = (patch: Partial<HrHome> = {}): HrHome => ({
  date: '2026-12-24', at: '2026-12-24T05:12:00Z', owner: null, attendance: false, setup: null, people: { working: 52, onNotice: 2, joined: 3, leaving: 1 }, phoneApp: null, documents: null, notice: null, notReady: null, ...patch,
});
const owner = (patch: Partial<OwnerHome> = {}): Pick<OwnerHome, 'needsYou' | 'late' | 'leaverLogins'> => ({ needsYou: [], late: [], leaverLogins: null, ...patch });
const counts = (patch: Partial<TodayCounts> = {}): TodayCounts => ({ in: 27, late: 4, notIn: 3, onLeave: null, startsLater: 6, off: 5, noShift: 1, hrMarks: 2, ...patch });
const waiting = (kinds: HrApprovalCounts['kinds'], forOwner = 0): HrApprovalCounts => ({ total: Object.values(kinds).reduce((sum, one) => sum + (one ?? 0), 0), kinds, forOwner, withManagers: 0 });

it('there is no home for somebody the server shows no people to', () => {
  expect(homeOf(home())).toEqual(home());
  for (const answer of [home({ people: null, lastPays: [] }), 'OFF', 'READ_ONLY', undefined] as const) expect(homeOf(answer)).toBeNull();
});

describe('to do', () => {
  const rows = (answer: HrApprovalCounts, isOwner = true) => toDoRows(answer, isOwner).map(({ title, count, to }) => [title, count, to?.replace('/hr/approvals', '')]);

  it('has the numbers of Approvals, each with its lines behind it', () => {
    expect(rows(waiting({ CORRECTION: 3, CHECK_IN: 5, CHECK_OUT: 2, DAY: 4, NEW_PHONE: 1, NOTICE: 1 }))).toEqual([
      ['Requests waiting for you', 3, '?kind=CORRECTION'], ['Check-ins to look at', 5, '?kind=CHECK_IN'], ['Days not complete', 6, undefined], ['Check-outs', 2, '?kind=CHECK_OUT'], ['Days', 4, '?kind=DAY'],
      ['New phones', 1, '?kind=NEW_PHONE'], ['Do not agree to the privacy notice, and check in by phone', 1, '?kind=NOTICE'],
    ]);
  });

  it('has the parts that not every company has only while something of them waits', () => {
    expect(rows(waiting({ CORRECTION: 1 })).map(([title]) => title)).toEqual(['Requests waiting for you', 'Check-ins to look at', 'Days not complete', 'New phones']);
    expect(rows(waiting({ LEAVE: 2, PERMISSION: 1, EXTRA_TIME: 3, HOLIDAY_WORK: 1, AFTER_LOCK: 1 })).map(([title]) => title)).toEqual([
      'Requests waiting for you', 'Requests for leave', 'Requests for permission', 'Check-ins to look at', 'Days not complete', 'Extra time to confirm', 'Work on holidays: a choice to enter', 'Changed after the month was closed', 'New phones',
    ]);
  });

  it('tells HR what waits for the Owner, and the Owner under "Needs you"', () => {
    expect(rows(waiting({ CORRECTION: 2 }, 1), false).at(-1)).toEqual(['1 of these waits for the Owner.', undefined, '?for=owner']);
    expect(rows(waiting({ CORRECTION: 2 }, 1)).at(-1)?.[0]).toBe('New phones');
  });

  it('is empty when nothing waits', () => expect(toDoRows(waiting({}), false)).toEqual([]));
});

describe('what needs the Owner', () => {
  const NONE = { total: 0, forOwner: 0 };
  const since = '2026-12-24T03:30:00Z';

  it('has the runs that wait, each with its name and its address', () => {
    const runs: OwnerHome['needsYou'] = [
      { month: '2026-12', since, id: 'm1', type: 'MONTHLY' }, { month: '2026-12', since: null, id: 'own-1', ownerOnly: true }, { month: '2026-12', since, id: 'l1', type: 'LEAVER', people: [{ id: 'e1', name: 'Asha Rao' }] },
    ];
    expect(needsYou(owner({ needsYou: runs }), NONE, null).rows.map(({ title, text, to }) => [title, text, to])).toEqual([
      ['Payroll of December 2026', 'Waits for your yes since 24 Dec 2026, 09:00', '/hr/payroll/runs/2026-12'],
      ['Your own payroll of December 2026', 'Waits for your yes', '/hr/payroll/runs/own-1'],
      ['Leaver run: Asha Rao', 'Waits for your yes since 24 Dec 2026, 09:00', '/hr/payroll/runs/l1'],
    ]);
  });

  it('has approvals for the Owner alone, or those that HR can decide too, and changes of pay', () => {
    const titles = (approvals: { total: number; forOwner: number }, changes: number | null) => needsYou(owner(), approvals, changes).rows.map(({ title, to }) => [title, to]);
    expect(titles({ total: 7, forOwner: 3 }, 2)).toEqual([['Changes of pay and accounts: 2', '/hr/payroll/changes'], ['Approvals for you alone: 3', '/hr/approvals?for=owner']]);
    expect(titles({ total: 4, forOwner: 0 }, null)).toEqual([['Approvals: 4', '/hr/approvals']]);
  });

  it('says that nothing waits only once all of it is known', () => {
    expect(needsYou(owner(), NONE, null)).toEqual({ rows: [], isNothing: true });
    expect(needsYou(owner(), NONE, 0).isNothing).toBe(true);
    expect([needsYou(owner(), undefined, null), needsYou(owner(), NONE, undefined), needsYou(owner({ leaverLogins: { text: 'Ravi has left.', to: '/hr/employees/ravi' } }), NONE, null)].map(({ isNothing }) => isNothing)).toEqual([false, false, false]);
  });

  it('names late runs, and says how many of each are still to be paid', () => {
    expect(lateRows(owner({ late: [
      { month: '2026-11', since: null }, { month: '2026-12', since: null, id: 'r2', type: 'LEAVER', people: [{ id: 'e1', name: 'Asha Rao' }], due: '2026-12-13', open: 0, held: 1 }, { month: '2027-01', since: null, id: 'r3', type: 'EXTRA', due: null, open: 2, held: 0 },
    ] }))).toEqual([
      { title: 'Payroll of November 2026', text: 'Approved, and not paid yet', to: '/hr/payroll/runs/2026-11', status: 'run-approved' },
      { title: 'Leaver run: Asha Rao', text: '1 salary is held. Due on 13 Dec 2026.', to: '/hr/payroll/runs/r2', status: 'run-approved' },
      { title: 'Extra run, January 2027', text: '2 people are not paid yet.', to: '/hr/payroll/runs/r3', status: 'run-approved' },
    ]);
  });
});

describe('today', () => {
  const today = (patch: Partial<HrToday> = {}): HrToday => ({ date: '2026-12-24', at: '2026-12-24T05:12:00Z', counts: counts(), notStarted: 7, shops: [], ...patch });

  it('counts everybody once', () => {
    expect(todayTiles(today()).map(({ label, count, caption }) => [label, count, caption])).toEqual([['In', 27, '4 of them late'], ['Not in', 3, 'people'], ['Starts later', 6, 'people'], ['Off', 5, 'people'], ['No shift', 1, 'person'], ['HR marks', 2, 'people']]);
    expect(everybodyToday(today())).toBe(51);
    expect(todayTiles(today({ counts: counts({ onLeave: 0 }) })).map(({ label }) => label)).toContain('On leave');
  });

  it('has one line for a shop, and every number behind it', () => {
    const shop = { shop: { id: 's1', name: 'Main shop' }, ...counts({ in: 19, notIn: 0 }) };
    expect([shopName(shop), shopText(shop)]).toEqual(['Main shop', '19 in, 4 late, 0 not in']);
    expect([shopName({ shop: null }), shopText(counts({ late: 0 }))]).toEqual(['No shop', '27 in, 3 not in']);
    expect(shopRows(shop, today({ counts: counts({ onLeave: 1 }) })).map(({ title, count, to }) => [title, count, to?.split('&shop=')[1]])).toEqual([
      ['In', 19, 's1&show=in'], ['Late', 4, 's1&show=late'], ['Not in', 0, undefined], ['On leave', 0, undefined], ['Starts later', 6, 's1&show=later'], ['Off', 5, 's1&show=off'], ['No shift', 1, 's1&show=no-shift'], ['HR marks', 2, 's1&show=hr-marks'],
    ]);
    expect(shopRows({ ...shop, shop: null }, today())[0].to).toBe('/hr/attendance?date=2026-12-24&shop=none&show=in');
  });
});

it('a look before the yes counts all of it, and leads to the history since the last one', () => {
  const look: OwnerHome['look'] = { added: { count: 23, people: [] }, left: nobody, bank: nobody, pay: { count: 2, people: [] }, endedParts: { count: 21, parts: [{ part: 'HRA', lastDay: '2026-12-31' }] }, sameNumber: { count: 1, numbers: [] } };
  expect(lookCount(look)).toBe(47);
  expect(endedText(look.endedParts)).toBe('HRA, last day 31 Dec 2026. And 20 more');
  const since = { at: '2026-12-01T05:00:00Z', day: '2026-12-01', month: '2026-11' };
  expect([historyPath(since), historyPath(since, 'setup')]).toEqual(['/hr/history?from=2026-12-01', '/hr/history?kind=setup&from=2026-12-01']);
});

it('a folded card says how much is in it', () => {
  expect([SUMMARY.run(null), SUMMARY.run({ month: '2026-12', status: 'REVIEW', people: 24, net: '1.00', before: null })]).toEqual(['No run yet', 'December 2026, in review']);
  expect([SUMMARY.late(1), SUMMARY.late(2), SUMMARY.people(1), SUMMARY.people(52), SUMMARY.phoneApp(40)]).toEqual(['1 run is not paid yet', '2 runs are not paid yet', '1 works here today', '52 work here today', '40 have joined']);
  expect([SUMMARY.documents(1), SUMMARY.documents(3), SUMMARY.documents(0), SUMMARY.notReady(4), SUMMARY.notReady(0)]).toEqual(['1 is over or ends soon', '3 are over or end soon', 'None ends soon', '4 missing', 'Everybody is ready']);
});
