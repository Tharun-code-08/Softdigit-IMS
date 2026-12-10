import { Navigate, Route, useLocation } from 'react-router-dom';

/** An old address of a page that moved; the query string (e.g. ?side=PAYABLE) and the hash come along. */
export function RedirectKeepingQuery({ to }: { to: string }) {
  const { search, hash } = useLocation();
  return <Navigate to={`${to}${search}${hash}`} replace />;
}

/**
 * Module partition: the GST and TDS pages moved from /accounting/... to /compliance/..., the rest of
 * each address unchanged. Bookmarks, emails and installed apps still open the old addresses.
 */
export const MOVED_TO_COMPLIANCE: Readonly<Record<string, string>> = {
  '/accounting/gst': '/compliance/gst',
  '/accounting/gst/einvoicing': '/compliance/gst/einvoicing',
  '/accounting/gst/registers': '/compliance/gst/registers',
  '/accounting/gst/gstr-2b': '/compliance/gst/gstr-2b',
  '/accounting/gst/parties': '/compliance/gst/parties',
  '/accounting/gst/portal-usage': '/compliance/gst/portal-usage',
  '/accounting/gst/bills-of-entry': '/compliance/gst/bills-of-entry',
  '/accounting/tds': '/compliance/tds',
  '/accounting/tds/report': '/compliance/tds/report',
  '/accounting/tds/challans': '/compliance/tds/challans',
  '/accounting/tds/26q': '/compliance/tds/26q',
};

/** The email log became Communication -> Email activity. */
export const MOVED_TO_COMMUNICATION: Readonly<Record<string, string>> = {
  '/settings/email-log': '/communication/email-activity',
};

/** The redirect routes for a table of moved pages, to place inside `<Routes>`. */
export const movedPageRoutes = (moved: Readonly<Record<string, string>>) =>
  Object.entries(moved).map(([from, to]) => <Route key={from} path={from} element={<RedirectKeepingQuery to={to} />} />);
