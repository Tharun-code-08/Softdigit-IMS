import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { APP_MANIFEST } from '@/lib/apps/manifest';
import { MOVED_TO_COMMUNICATION, MOVED_TO_COMPLIANCE, movedPageRoutes } from './moved-pages';

afterEach(cleanup);

function Where() {
  const { pathname, search, hash } = useLocation();
  return <p data-testid="where">{pathname + search + hash}</p>;
}

/** Where opening `url` ends up, with only the redirects and a page that shows the address. */
function open(url: string) {
  render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        {movedPageRoutes(MOVED_TO_COMPLIANCE)}
        {movedPageRoutes(MOVED_TO_COMMUNICATION)}
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
  const where = screen.getByTestId('where').textContent;
  cleanup();
  return where;
}

describe('GST and TDS pages moved to /compliance (module partition)', () => {
  it('opens the new page from every old address', () => {
    for (const [from, to] of Object.entries(MOVED_TO_COMPLIANCE)) {
      expect(to).toBe(from.replace('/accounting/', '/compliance/'));
      expect(open(from)).toBe(to);
    }
  });

  it('keeps the query string and the hash the old links carried', () => {
    expect(open('/accounting/gst/registers?tab=gstr3b&from=2026-10-01&to=2026-10-31&registrationId=reg-29')).toBe('/compliance/gst/registers?tab=gstr3b&from=2026-10-01&to=2026-10-31&registrationId=reg-29');
    expect(open('/accounting/gst/registers?tab=purchases')).toBe('/compliance/gst/registers?tab=purchases');
    expect(open('/accounting/gst/gstr-2b?id=imp-1')).toBe('/compliance/gst/gstr-2b?id=imp-1');
    expect(open('/accounting/gst/bills-of-entry?bill=b2')).toBe('/compliance/gst/bills-of-entry?bill=b2');
    expect(open('/accounting/gst/bills-of-entry?record=boe-1')).toBe('/compliance/gst/bills-of-entry?record=boe-1');
    expect(open('/accounting/tds/challans?challan=ch-1')).toBe('/compliance/tds/challans?challan=ch-1');
    expect(open('/accounting/gst?x=1#gst-hsn-heading')).toBe('/compliance/gst?x=1#gst-hsn-heading');
  });

  it('leaves other accounting addresses alone', () => {
    expect(open('/accounting/journals')).toBe('/accounting/journals');
    // An API-looking path that only shares the prefix.
    expect(open('/accounting/gst-reports')).toBe('/accounting/gst-reports');
  });

  it('covers every GST and TDS page of the Compliance app, and nothing else', () => {
    const pages = APP_MANIFEST.find((app) => app.id === 'compliance')!
      .sections.flatMap((section) => section.links.map((link) => link.path))
      .filter((path) => /^\/compliance\/(gst|tds)(\/|$)/.test(path));
    // Product tax and Party tax identity were made in Compliance: they never had an address under /accounting.
    const madeInCompliance = ['/compliance/gst/products', '/compliance/gst/party-tax'];
    expect(pages).toHaveLength(13);
    expect(Object.values(MOVED_TO_COMPLIANCE).sort()).toEqual(pages.filter((path) => !madeInCompliance.includes(path)).sort());
  });
});

describe('The email log moved to Communication', () => {
  it('opens Email activity from the old address, keeping the query', () => {
    expect(MOVED_TO_COMMUNICATION).toEqual({ '/settings/email-log': '/communication/email-activity' });
    expect(open('/settings/email-log')).toBe('/communication/email-activity');
    expect(open('/settings/email-log?status=FAILED')).toBe('/communication/email-activity?status=FAILED');
  });

  it('is a link of the Admin app, and the old Email log link is gone', () => {
    const links = APP_MANIFEST.flatMap((app) => app.sections.flatMap((section) => section.links));
    expect(links.some((link) => link.path === '/communication/email-activity')).toBe(true);
    expect(links.some((link) => link.path === '/settings/email-log')).toBe(false);
  });
});
