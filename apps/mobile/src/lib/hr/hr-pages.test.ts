import { expect, it } from 'vitest';
import { checkIn, correction, leave, newPhone, notice, permission } from './approval-fixtures';
import { awayPage, balancePage, isHrPage, linePage, linkedPage, typeRulesPage } from './hr-pages';

const day = (person: string, date: string) => ({ pathname: '/hr/day', params: { person, date } });

it('knows its own pages by their address', () => {
  expect(['/hr', '/hr/day', '/', '/hrx', '/pos', '/step-up'].map(isHrPage)).toEqual([true, true, false, false, false, false]);
});

it('a line opens its day, leave or permission, and a phone nothing yet', () => {
  expect([correction(), checkIn(), leave(), permission()].map((line) => linePage(line))).toEqual([
    { href: day('e1', '2026-12-21'), label: 'Open the day' },
    { href: day('e1', '2026-12-23'), label: 'Open the day' },
    { href: { pathname: '/hr/leave-request', params: { id: 'l1' } }, label: 'Open the leave' },
    { href: { pathname: '/hr/permission-request', params: { id: 'm1' } }, label: 'Open the permission' },
  ]);
  expect([newPhone(), notice()].map((line) => linePage(line))).toEqual([null, null]);
  // Also one that is too old to change.
  expect(linePage(correction({ day: null, alone: 'TOO_OLD' }))?.label).toBe('Open the day');
});

it('a link names a page beside the list, as on the website', () => {
  const today = '2026-12-23';
  expect(linkedPage({ open: 'e1:2026-12-21' }, today)).toEqual(day('e1', '2026-12-21'));
  // A day still to come is today, like there.
  expect(linkedPage({ open: 'e1:2027-02-01' }, today)).toEqual(day('e1', today));
  expect(linkedPage({ leave: 'l1' }, today)).toEqual({ pathname: '/hr/leave-request', params: { id: 'l1' } });
  expect(linkedPage({ permission: 'm1' }, today)).toEqual({ pathname: '/hr/permission-request', params: { id: 'm1' } });
});

it('leaves out what is no person, no day or no request', () => {
  for (const address of [{}, { open: '' }, { open: 'e1' }, { open: ':2026-12-21' }, { open: '../x:2026-12-21' }, { leave: '../approve' }, { permission: 'a b' }]) expect(linkedPage(address, '2026-12-23')).toBeNull();
});

it('what somebody has left, who is away and the rules of a leave type have pages of their own', () => {
  expect(typeRulesPage('casual')).toEqual({ pathname: '/hr/leave-type-rules', params: { id: 'casual' } });
  expect(balancePage('e1')).toEqual({ pathname: '/hr/leave-person', params: { person: 'e1' } });
  expect([awayPage('2027-01-04'), awayPage('2027-01-04', 'none')]).toEqual([{ pathname: '/hr/leave-away', params: { date: '2027-01-04' } }, { pathname: '/hr/leave-away', params: { date: '2027-01-04', shop: 'none' } }]);
});
