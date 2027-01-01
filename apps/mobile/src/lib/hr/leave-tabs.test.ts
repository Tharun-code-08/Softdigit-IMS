import { expect, it } from 'vitest';
import { hrRouteFor } from './hr-links';
import { IMPORT_OPENING, LEAVE_SETTINGS, leavePath, leaveTabs, permissionPath } from './leave-tabs';

it('the pages of leave stand beside each other, and each of them opens here', () => {
  expect(leaveTabs(true).map(({ label }) => label)).toEqual(['Requests', 'Calendar', 'Who is away', 'Balances', 'Permission', 'Year end', 'Leave types']);
  for (const { address } of leaveTabs(true)) expect(hrRouteFor(address), address).not.toBeNull();
  expect(leaveTabs(false).map(({ label }) => label)).not.toContain('Permission');
});

it('those with a shop keep the one that is chosen', () => {
  for (const address of ['/hr/leave/requests', '/hr/leave/calendar', '/hr/leave/away', '/hr/leave/balances', '/hr/leave/permission']) expect(hrRouteFor(`${address}?shop=s1`), address).toMatch(/\?shop=s1$/);
});

it('a leave, a permission, the settings and the import open here', () => {
  expect([hrRouteFor(leavePath('l1')), hrRouteFor(permissionPath('m1'))]).toEqual(['/hr/leave-request?id=l1', '/hr/permission-request?id=m1']);
  expect([hrRouteFor(LEAVE_SETTINGS), hrRouteFor(IMPORT_OPENING)]).toEqual(['/hr/leave-settings', '/hr/leave-import']);
});
