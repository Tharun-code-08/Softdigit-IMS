import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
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

  it('open attendance: a day, a month, the selfies, and the day of a person from any of them', () => {
    expect(hrRouteFor('/hr/attendance')).toBe('/hr/attendance');
    expect(hrRouteFor('/hr/attendance?date=2026-12-24&shop=none&show=no-shift')).toBe('/hr/attendance?date=2026-12-24&shop=none&show=no-shift');
    expect(hrRouteFor('/hr/attendance?date=soon&show=everybody')).toBe('/hr/attendance');
    expect(hrRouteFor('/hr/attendance/month?month=2026-12&shop=s1')).toBe('/hr/attendance-month?month=2026-12&shop=s1');
    expect(hrRouteFor(`/hr/attendance/month?month=2026-12&open=${ID}&day=2026-12-21`)).toBe(`/hr/day?person=${ID}&date=2026-12-21`);
    // Without a day there is no day to open.
    expect(hrRouteFor(`/hr/attendance/month?month=2026-12-01&open=${ID}`)).toBe('/hr/attendance-month');
    expect(hrRouteFor('/hr/attendance/selfies?date=2026-12-24&show=look')).toBe('/hr/attendance-selfies?date=2026-12-24&show=look');
    expect(hrRouteFor('/hr/attendance/selfies?show=faces')).toBe('/hr/attendance-selfies?show=faces');
  });

  it('open the roster with its shifts, holidays and shops', () => {
    expect(hrRouteFor('/hr/roster')).toBe('/hr/roster');
    expect(hrRouteFor('/hr/roster?week=2026-12-21&shop=none&assign=yes')).toBe('/hr/roster?week=2026-12-21&shop=none&assign=yes');
    expect(hrRouteFor('/hr/roster?week=next&assign=all')).toBe('/hr/roster');
    expect(hrRouteFor('/hr/roster/shifts?edit=new&archived=yes')).toBe('/hr/roster-shifts?edit=new&archived=yes');
    expect(hrRouteFor(`/hr/roster/holidays?year=2027&edit=${ID}`)).toBe(`/hr/roster-holidays?year=2027&edit=${ID}`);
    expect(hrRouteFor('/hr/roster/holidays?year=27')).toBe('/hr/roster-holidays');
    expect(hrRouteFor(`/hr/roster/shops?edit=${ID}`)).toBe(`/hr/roster-shops?edit=${ID}`);
  });

  it('open the reports with their period, and the day of a person from the late and the absent one', () => {
    expect(hrRouteFor('/hr/reports')).toBe('/hr/reports');
    expect(hrRouteFor('/hr/reports?from=2026-11-01&to=2026-11-30&shop=s1')).toBe('/hr/reports?from=2026-11-01&to=2026-11-30&shop=s1');
    expect(hrRouteFor('/hr/reports/late?from=2026-11-01&search=EMP-1')).toBe('/hr/reports?report=late&from=2026-11-01&search=EMP-1');
    expect(hrRouteFor(`/hr/reports/absent?open=${ID}%3A2026-12-21`)).toBe(`/hr/day?person=${ID}&date=2026-12-21`);
    expect(hrRouteFor('/hr/reports/joiners-and-leavers')).toBe('/hr/reports?report=joiners-and-leavers');
  });

  it('keep what was searched for, written so that it stays one value', () => {
    expect(hrRouteFor('/hr/attendance?q=asha+rao')).toBe('/hr/attendance?q=asha%20rao');
    expect(hrRouteFor('/hr/reports/absent?search=a%26report%3Dlate%23x')).toBe('/hr/reports?report=absent&search=a%26report%3Dlate%23x');
    expect(hrRouteFor('/hr/attendance?q=%F0%9F%98%80')).toBe('/hr/attendance?q=%F0%9F%98%80');
    // Half a sign, and more than the server searches for.
    expect(hrRouteFor('/hr/attendance?q=\ud83d')).toBe('/hr/attendance');
    expect(hrRouteFor(`/hr/attendance?q=${'a'.repeat(101)}`)).toBe('/hr/attendance');
  });

  it('say nothing to a page that it does not know', () => {
    expect(hrRouteFor('/hr/approvals?for=everybody')).toBe('/hr/approvals');
    expect(hrRouteFor('/hr/approvals?for=owner&shop=%2F..&toString=1#x')).toBe('/hr/approvals?for=owner');
    expect(hrRouteFor('/hr/approvals?kind=%E0%A4%A&kind')).toBe('/hr/approvals');
    expect(hrRouteFor('/hr/history?kind=everything&from=0002-01-01&to=soon')).toBe('/hr/history');
    expect(hrRouteFor('/hr?for=owner')).toBe('/hr');
  });

  it('stay with the website when this app does not know them', () => {
    for (const link of [
      '/hr/roster/other', '/hr/settings/company/x', '/hr/leave/other', `/hr/employees/${ID}/edit/x`, '/hr/attendance/reports', '/hr/payroll/runs', '/hr/payroll/other', '/hr/statutory/PF-2027-01', '/hr/reports/pay',
      '/hr/approvals/1', '/hr/../settings', '/hr/toString', '/hr//approvals', '/hr/employees/../x?tab=history',
    ]) expect(hrRouteFor(link), link).toBeNull();
  });

  it('lead only to pages that are there', () => {
    const source = readFileSync(path.resolve(__dirname, 'hr-links.ts'), 'utf8');
    const routes = new Set([...source.matchAll(/'(\/hr(?:\/[a-z-]+)?)'/g)].map(([, route]) => route));
    for (const tab of ['', 'job', 'leave', 'login', 'documents', 'payslips', 'bank', 'salary', 'history']) routes.add(hrRouteFor(`/hr/employees/${ID}?tab=${tab}`)?.split('?')[0] ?? tab);
    expect(routes.size).toBeGreaterThan(45);
    const isThere = (route: string) => existsSync(path.resolve(__dirname, `../../../app/(app)${route === '/hr' ? '/hr/index' : route}.tsx`));
    expect([...routes].filter((route) => !isThere(route))).toEqual([]);
  });

  it('open every page of payroll', () => {
    for (const link of [
      '/hr/payroll', `/hr/payroll?leaver=${ID}`, '/hr/payroll/runs/2026-12', `/hr/payroll/runs/2026-12?part=Payslips&open=${ID}`, '/hr/payroll/trial', '/hr/payroll/structures', '/hr/payroll/covers', '/hr/payroll/changes', '/hr/payroll/components',
      '/hr/payroll/setup', '/hr/payroll/opening', '/hr/payroll/opening/import', '/hr/advances', `/hr/advances?open=${ID}`, '/hr/statutory', '/hr/statutory?open=PF-2027-01', '/hr/reports/salary-register', '/hr/reports/cost-by-shop',
      ...['salary', 'payslips', 'bank'].map((tab) => `/hr/employees/${ID}?tab=${tab}`),
    ]) expect(hrRouteFor(link), link).toMatch(/^\/hr\/[a-z-]+/);
  });

  it('open a run with its parts, a payslip of it, and what is typed for one person', () => {
    expect([`/hr/payroll/runs/${ID}`, '/hr/payroll/runs/2026-12?part=Check', '/hr/payroll/runs/2026-12?part=Payslips', '/hr/payroll/runs/2026-12?part=Payments', `/hr/payroll/runs/2026-12?part=Payslips&open=${ID}`].map(hrRouteFor)).toEqual([
      `/hr/payroll-run?id=${ID}`, '/hr/payroll-run?id=2026-12&part=Check', '/hr/payroll-run?id=2026-12&part=Payslips', '/hr/payroll-run?id=2026-12&part=Payments', `/hr/payslip?run=2026-12&person=${ID}`,
    ]);
    expect([`/hr/payroll/runs/2026-12?part=Inputs&open=${ID}`, `/hr/payroll/runs/${ID}?part=Inputs&open=${ID}&of=2026-11`, '/hr/payroll/trial?month=2026-12'].map(hrRouteFor)).toEqual([
      `/hr/payroll-run?id=2026-12&part=Inputs&person=${ID}`, `/hr/payroll-run?id=${ID}&part=Inputs&person=${ID}&of=2026-11`, '/hr/payroll-trial?month=2026-12',
    ]);
  });

  it('name for payroll what the website and the server ask for', () => {
    expect([
      '/hr/payroll?leaver=choose', `/hr/payroll?leaver=${ID}`, '/hr/payroll?leaver=../x', `/hr/payroll/runs/${ID}?part=Inputs&open=${ID}&of=2026-12`, '/hr/payroll/runs/2026-12?part=Everything&open=a%20b', `/hr/payroll/structures?employee=${ID}&month=2026-12`,
      `/hr/employees/${ID}?tab=salary&month=2027-01`, '/hr/advances?show=all', '/hr/payroll/covers?month=2027-01&show=open', '/hr/statutory?kind=PROFESSIONAL_TAX', '/hr/statutory?open=../PF', '/hr/payroll/opening?month=2027-01&show=missing',
      '/hr/reports/cost-by-shop?from=2026-11&to=2026-13',
    ].map(hrRouteFor)).toEqual([
      '/hr/payroll-leaver', `/hr/payroll-leaver?person=${ID}`, '/hr/payroll', `/hr/payroll-run?id=${ID}&part=Inputs&person=${ID}&of=2026-12`, '/hr/payroll-run?id=2026-12', `/hr/employee-salary?id=${ID}&month=2026-12`,
      `/hr/employee-salary?id=${ID}&month=2027-01`, '/hr/pay-advances?show=all', '/hr/pay-covers?month=2027-01&show=open', '/hr/pay-dues?kind=PROFESSIONAL_TAX', '/hr/pay-dues', '/hr/pay-opening?month=2027-01&show=missing',
      '/hr/pay-report?report=cost-by-shop&from=2026-11',
    ]);
  });

  it('open the staff records with their tabs, and the form', () => {
    expect([
      '/hr/employees', '/hr/employees?status=ON_NOTICE', '/hr/employees?rows=all&search=asha%20rao', `/hr/employees?department=${ID}&status=SOMETHING`, '/hr/employees/new',
      `/hr/employees/${ID}`, `/hr/employees/${ID}/edit`, `/hr/employees/${ID}?tab=job`, `/hr/employees/${ID}?tab=login`, `/hr/employees/${ID}?tab=leave`, `/hr/employees/${ID}?tab=documents`, `/hr/employees/${ID}?tab=overview`, `/hr/employees/${ID}?tab=toString`, '/hr/employees/import',
    ].map(hrRouteFor)).toEqual([
      '/hr/employees', '/hr/employees?status=ON_NOTICE', '/hr/employees?rows=all&search=asha%20rao', `/hr/employees?department=${ID}`, '/hr/employee-form',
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
