import { describe, expect, it } from 'vitest';
import { hrRouteFor, isHrLink } from './hr-links';

describe('HR links of a notification', () => {
  it('open the page this app has, with the part of it that the link is about', () => {
    expect(hrRouteFor('/hr/approvals')).toBe('/hr/approvals');
    expect(hrRouteFor('/hr/approvals?for=owner')).toBe('/hr/approvals?for=owner');
    expect(hrRouteFor('/hr')).toBe('/hr');
    expect(hrRouteFor('/hr/approvals/')).toBe('/hr/approvals');
  });

  it('say nothing to a page that it does not know', () => {
    expect(hrRouteFor('/hr/approvals?for=everybody')).toBe('/hr/approvals');
    expect(hrRouteFor('/hr/approvals?for=owner&shop=%2F..&toString=1#x')).toBe('/hr/approvals?for=owner');
    expect(hrRouteFor('/hr?for=owner')).toBe('/hr');
  });

  it('stay with the website for the pages this app does not have yet', () => {
    for (const link of ['/hr/payroll/changes', '/hr/history?from=2026-12-24&to=2026-12-24', '/hr/employees/3f2b8c1e-0a4d-4b7e-9c11-2d5e6f7a8b9c?tab=history', '/hr/approvals/1', '/hr/../settings', '/hr/toString', '/hr//approvals']) {
      expect(hrRouteFor(link)).toBeNull();
    }
  });

  it('are told from every other link', () => {
    expect(['/hr', '/hr/approvals?for=owner', '/hr?x=1', ' /hr/history '].every(isHrLink)).toBe(true);
    for (const link of ['/hrx', '/approvals/hr', 'https://example.com/hr', 'hr', '', null, undefined, 42]) expect(isHrLink(link)).toBe(false);
  });
});
