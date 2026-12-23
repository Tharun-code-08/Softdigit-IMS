import { Navigate, useLocation } from 'react-router-dom';

/** Leads the addresses HR pages had inside Inventory to their new ones. Everything after the question mark is kept. */
export function OldHrAddress() {
  const { pathname: address, search } = useLocation();
  const pathname = address.replace(/\/+$/, '');
  const params = new URLSearchParams(search);
  const record = pathname === '/employees' ? params.get('record') : null;
  if (record) return <Navigate to={`/hr/employees/${encodeURIComponent(record)}`} replace />;
  return <Navigate to={`/hr${pathname}${search}`} replace />;
}
