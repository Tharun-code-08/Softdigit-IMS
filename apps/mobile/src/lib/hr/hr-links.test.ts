import { describe, expect, it } from 'vitest';
import { hrRouteFor, isHrLink } from './hr-links';

const ID = '3f2b8c1e-0a4d-4b7e-9c11-2d5e6f7a8b9c';

describe('HR addresses of the website', () => {
  it.each([
    ['/hr', '/hr'],
    ['/hr/approvals', '/hr/approvals'],
    ['/hr/approvals/', '/hr/approvals'],
    ['/hr/approvals?for=owner', '/hr/approvals?for=owner'],
    ['/hr/approvals?kind=CHECK_IN', '/hr/approvals?kind=CHECK_IN'],
    ['/hr/approvals?tab=decided&shop=none', '/hr/approvals?tab=decided&shop=none'],
    [`/hr/approvals?open=${ID}%3A2026-12-21`, `/hr/approvals?open=${ID}:2026-12-21`],
    ['/hr/history?from=2026-12-24&to=2026-12-25', '/hr/history?from=2026-12-24&to=2026-12-25'],
    ['/hr/history?kind=setup&from=2026-12-01', '/hr/history?kind=setup&from=2026-12-01'],
    ['/hr/setup', '/hr/setup'],
    ['/hr/setup?show=Still+open', '/hr/setup?show=open'],
    ['/hr/setup?show=Still%20open', '/hr/setup?show=open'],
  ])('%s opens here', (link, route) => {
    expect(hrRouteFor(link)).toBe(route);
  });

  it('open what this app has of a person: a day, a request, and what was changed', () => {
    expect(hrRouteFor(`/hr/attendance?date=2026-12-21&open=${ID}`)).toBe(`/hr/day?person=${ID}&date=2026-12-21`);
    expect(hrRouteFor(`/hr/leave/requests?open=${ID}`)).toBe(`/hr/leave-request?id=${ID}`);
    expect(hrRouteFor(`/hr/leave/permission?month=2026-12&open=${ID}`)).toBe(`/hr/permission-request?id=${ID}`);
    expect(hrRouteFor(`/hr/employees/${ID}?tab=history`)).toBe(`/hr/history?person=${ID}`);
  });

  it('say nothing to a page that it does not know', () => {
    expect(hrRouteFor('/hr/approvals?for=everybody')).toBe('/hr/approvals');
    expect(hrRouteFor('/hr/approvals?for=owner&shop=%2F..&toString=1#x')).toBe('/hr/approvals?for=owner');
    expect(hrRouteFor('/hr/approvals?kind=%E0%A4%A&kind')).toBe('/hr/approvals');
    expect(hrRouteFor('/hr/history?kind=everything&from=0002-01-01&to=soon')).toBe('/hr/history');
    expect(hrRouteFor('/hr?for=owner')).toBe('/hr');
  });

  it('stay with the website for the pages this app does not have yet', () => {
    for (const link of [
      '/hr/payroll/changes', '/hr/payroll/runs/2026-12?part=Payslips', '/hr/advances?open=d1', '/hr/roster/shops', '/hr/settings/leave', '/hr/settings/privacy-notice', '/hr/settings/company/x', '/hr/leave/balances',
      `/hr/employees/${ID}?tab=bank`, `/hr/employees/${ID}?tab=salary&month=2027-01`, `/hr/employees/${ID}?tab=payslips`, `/hr/employees/${ID}/edit/x`,
      '/hr/attendance', '/hr/attendance?date=2026-12-24&show=in', '/hr/leave/requests', '/hr/leave/permission?month=2026-12',
      '/hr/approvals/1', '/hr/../settings', '/hr/toString', '/hr//approvals', '/hr/employees/../x?tab=history',
    ]) expect(hrRouteFor(link), link).toBeNull();
  });

  it('open the staff records with their tabs, and the form', () => {
    expect([
      '/hr/employees', '/hr/employees?status=ON_NOTICE', '/hr/employees?rows=all&search=asha%20rao', `/hr/employees?department=${ID}&status=SOMETHING`, '/hr/employees/new',
      `/hr/employees/${ID}`, `/hr/employees/${ID}/edit`, `/hr/employees/${ID}?tab=job`, `/hr/employees/${ID}?tab=login`, `/hr/employees/${ID}?tab=leave`, `/hr/employees/${ID}?tab=documents`, `/hr/employees/${ID}?tab=overview`, `/hr/employees/${ID}?tab=toString`, '/hr/employees/import',
    ].map(hrRouteFor)).toEqual([
      '/hr/employees', '/hr/employees?status=ON_NOTICE', '/hr/employees?rows=all', `/hr/employees?department=${ID}`, '/hr/employee-form',
      `/hr/employee?id=${ID}`, `/hr/employee-form?id=${ID}`, `/hr/employee-job?id=${ID}`, `/hr/employee-login?id=${ID}`, `/hr/employee-leave?id=${ID}`, `/hr/employee-documents?id=${ID}`, `/hr/employee?id=${ID}`, `/hr/employee?id=${ID}`, '/hr/employee-import',
    ]);
  });

  it('open the settings of the company, the departments and the roles', () => {
    expect(['/hr/settings', '/hr/settings/company', '/hr/settings/departments', '/hr/settings/departments?archived=yes', '/hr/settings/departments?archived=no', '/hr/settings/roles'].map(hrRouteFor)).toEqual([
      '/hr/company-settings', '/hr/company-settings', '/hr/departments', '/hr/departments?archived=yes', '/hr/departments', '/hr/roles',
    ]);
  });

  it('are told from every other link', () => {
    expect(['/hr', '/hr/approvals?for=owner', '/hr?x=1', ' /hr/history '].every(isHrLink)).toBe(true);
    for (const link of ['/hrx', '/approvals/hr', 'https://example.com/hr', '@example.com/hr', 'hr', '', null, undefined, 42]) expect(isHrLink(link)).toBe(false);
  });
});
