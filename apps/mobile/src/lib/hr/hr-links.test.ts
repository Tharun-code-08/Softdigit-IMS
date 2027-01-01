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
    ['/hr/leave', '/hr/leave-requests'],
    ['/hr/leave/requests', '/hr/leave-requests'],
    [`/hr/leave/requests?status=WAITING&type=${ID}&shop=none`, `/hr/leave-requests?status=WAITING&type=${ID}&shop=none`],
    ['/hr/leave/requests?status=SOON&open=../x', '/hr/leave-requests'],
    ['/hr/leave/calendar?month=2027-01&shop=none', '/hr/leave-calendar?month=2027-01&shop=none'],
    ['/hr/leave/calendar?month=2027-13', '/hr/leave-calendar'],
    [`/hr/leave/calendar?month=2027-01&open=${ID}`, `/hr/leave-request?id=${ID}`],
    ['/hr/leave/away?date=2027-01-04', '/hr/leave-away?date=2027-01-04'],
    ['/hr/leave/balances', '/hr/leave-balances'],
    [`/hr/leave/balances?open=${ID}&year=2027`, `/hr/leave-person?person=${ID}&year=2027`],
    ['/hr/leave/permission?month=2026-12', '/hr/permission?month=2026-12'],
    ['/hr/leave/balances/import', '/hr/leave-import'],
    ['/hr/leave/types?archived=yes', '/hr/leave-types?archived=yes'],
    ['/hr/leave/types?archived=no', '/hr/leave-types'],
    [`/hr/leave/year-end?year=2026&type=${ID}`, `/hr/leave-year-end?year=2026&type=${ID}`],
    ['/hr/settings/leave', '/hr/leave-settings'],
    ['/hr/month-close', '/hr/month-close'],
    ['/hr/month-close?month=2026-12&kind=NEW_PHONE&shop=none', '/hr/month-close?month=2026-12&kind=NEW_PHONE&shop=none'],
    ['/hr/month-close?month=soon&kind=ALL', '/hr/month-close'],
    ['/hr/settings/privacy-notice', '/hr/privacy-notice'],
    ['/hr/settings/privacy-notice?view=Who+has+read+it&show=NOT_YET', '/hr/privacy-notice?view=people&show=NOT_YET'],
    ['/hr/settings/privacy-notice?view=Who+has+read+it&show=ALL', '/hr/privacy-notice?view=people'],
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
      '/hr/payroll/changes', '/hr/payroll/runs/2026-12?part=Payslips', '/hr/advances?open=d1', '/hr/roster/shops', '/hr/settings/company',
      '/hr/employees', '/hr/employees/new', `/hr/employees/${ID}`, `/hr/employees/${ID}?tab=login`, `/hr/employees/${ID}/edit`,
      '/hr/attendance', '/hr/attendance?date=2026-12-24&show=in',
      '/hr/approvals/1', '/hr/../settings', '/hr/toString', '/hr//approvals', '/hr/employees/../x?tab=history',
    ]) expect(hrRouteFor(link), link).toBeNull();
  });

  it('are told from every other link', () => {
    expect(['/hr', '/hr/approvals?for=owner', '/hr?x=1', ' /hr/history '].every(isHrLink)).toBe(true);
    for (const link of ['/hrx', '/approvals/hr', 'https://example.com/hr', '@example.com/hr', 'hr', '', null, undefined, 42]) expect(isHrLink(link)).toBe(false);
  });
});
