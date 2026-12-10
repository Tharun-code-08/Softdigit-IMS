import { describe, expect, it } from 'vitest';
import { breadcrumbRoutes, type BreadcrumbContext } from './breadcrumbs';

const ctx = (search = ''): BreadcrumbContext => ({
  homeHref: '/dashboard',
  params: {},
  searchParams: new URLSearchParams(search),
  labels: {},
});
const route = (path: string) => {
  const found = breadcrumbRoutes.find((entry) => entry.path === path);
  if (!found) throw new Error(`no breadcrumb rule for ${path}`);
  return found;
};
const labels = (path: string, search = '') => route(path).buildItems(ctx(search)).map((item) => item.label);

describe('breadcrumbs', () => {
  it('names the Reports home as the list of all reports, not as one of them', () => {
    expect(labels('/reports')).toEqual(['Home', 'All reports']);
    expect(route('/reports').subtitle?.(ctx())).toBe('Every report of the workspace, by area.');
  });

  it('names the report that is open, also one without an entry of its own', () => {
    expect(labels('/reports', 'tab=low-stock')).toEqual(['Home', 'Reports', 'Low Stock']);
    expect(labels('/reports', 'tab=dead-stock')).toEqual(['Home', 'Reports', 'Dead stock']);
    expect(route('/reports').subtitle?.(ctx('tab=dead-stock'))).toBeUndefined();
  });

  it('treats a tab that is not a report id as the list of all reports', () => {
    expect(labels('/reports', 'tab=%3Cb%3Ex')).toEqual(['Home', 'All reports']);
  });

  // One app per page: bills, payments, credit notes and statements are Accounting pages.
  it.each(['/invoices', '/invoices/new', '/credit-notes', '/payments', '/payments/new', '/statements', '/supplier-bills', '/supplier-payments', '/landed-costs'])(
    'starts %s with Accounting',
    (path) => {
      expect(labels(path).slice(0, 2)).toEqual(['Home', 'Accounting']);
    },
  );
});
