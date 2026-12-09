import { describe, expect, it } from 'vitest';
import { APP_MANIFEST } from '@/lib/apps/manifest';
import { visibleApps } from '@/lib/apps/resolve';
import type { AuthUser } from '@/store/authStore';
import { LayoutDashboard } from '@/components/ui/icons';
import { REPORT_GROUPS, REPORT_TABS, matchesPageSearch, reportPageCards, type ReportPage } from './report-catalog';

const owner = { id: 'u', name: 'Owner', role: 'OWNER', permissions: [] } as unknown as AuthUser;
const manifestLinks = APP_MANIFEST.flatMap((app) => app.sections.flatMap((section) => section.links.map((link) => ({ app: app.id, link }))));
const pages = REPORT_GROUPS.flatMap((group) => group.pages ?? []);
const linked = pages.flatMap((page) => ('linkId' in page ? [page.linkId] : []));

describe('report catalogue', () => {
  it('puts every report of the Reports page in exactly one area', () => {
    const tabs = REPORT_GROUPS.flatMap((group) => group.tabs);
    expect([...tabs].sort()).toEqual([...REPORT_TABS].sort());
  });

  it('gives each report one card: no page is listed twice, and each names a page of the page list', () => {
    const ids = pages.map((page) => page.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(linked).size).toBe(linked.length);
    const known = new Set(manifestLinks.map((entry) => entry.link.id));
    expect(linked.filter((id) => !known.has(id))).toEqual([]);
    // A card with an address of its own goes to a page the page list knows too.
    const paths = new Set(manifestLinks.map((entry) => entry.link.path));
    expect(pages.flatMap((page) => ('to' in page && !paths.has(page.to) ? [page.to] : []))).toEqual([]);
  });

  it('lists every report of the books and every return, so Reports is the one place to find a report', () => {
    const booksReports = manifestLinks.filter((entry) => entry.link.path.startsWith('/accounting/reports/')).map((entry) => entry.link.id);
    expect(booksReports.length).toBeGreaterThanOrEqual(13);
    expect(booksReports.filter((id) => !linked.includes(id))).toEqual([]);
    for (const id of ['statements', 'gst-registers', 'gstr2b', 'tds-report', 'tds-26q']) expect(linked).toContain(id);
  });

  it('always shows a card that names its own address, and takes the rest from the apps the user can open', () => {
    const overview = REPORT_GROUPS.find((group) => group.label === 'Overview')?.pages;
    expect(reportPageCards(overview, [])).toEqual([expect.objectContaining({ id: 'enterprise-reports', to: '/reports/enterprise', locked: false, app: null })]);
    const accounts = REPORT_GROUPS.find((group) => group.label === 'Accounts')?.pages;
    expect(reportPageCards(accounts, [])).toEqual([]);
    expect(reportPageCards(undefined, visibleApps(owner, null, 'ACTIVE'))).toEqual([]);
  });

  it('names the app a report opens in, but not Reports itself, and carries the page’s search words', () => {
    const icon = LayoutDashboard;
    const sample: ReportPage[] = [
      { id: 'a', linkId: 'reports', label: 'All', description: '', icon },
      { id: 'b', linkId: 'gst-registers', label: 'GST', description: '', icon },
    ];
    const cards = reportPageCards(sample, visibleApps(owner, null, 'NOT_SET_UP'));
    expect(cards.map((card) => [card.id, card.to, card.app])).toEqual([['a', '/reports', null], ['b', '/compliance/gst/registers', 'Compliance']]);
    expect(cards[1].keywords).toContain('GSTR-1');
    expect(matchesPageSearch(cards[1], 'Tax', 'gstr-1 compliance')).toBe(true);
    expect(matchesPageSearch(cards[1], 'Tax', 'gstr-1 accounting')).toBe(false);
    expect(matchesPageSearch(cards[1], 'Tax', '   ')).toBe(true);
  });
});
