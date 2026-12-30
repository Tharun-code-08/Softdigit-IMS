import { describe, expect, it } from 'vitest';
import { resolveDocumentTitle } from './page-titles';

describe('the title of the browser tab', () => {
  it.each([
    ['/hr/leave/balances', 'Leave balances'], ['/hr/leave/balances/import', 'Import opening balances'], ['/hr/leave/types', 'Leave types'], ['/hr/settings/leave', 'Leave settings'],
  ])('of %s names the page and HR', (path, page) => {
    expect(resolveDocumentTitle(path)).toBe(resolveDocumentTitle('/hr/roster').replace('Roster', page));
  });

  it.each([['/crm/leads', 'Leads'], ['/crm/leads/new', 'Add lead'], ['/crm/leads/abc', 'Lead'], ['/crm/import', 'Import leads'], ['/crm/settings', 'CRM settings']])('of %s names the page and the CRM', (path, page) => {
    expect(resolveDocumentTitle(path)).toMatch(new RegExp(`^${page} \\| CRM \\|`));
  });
});
