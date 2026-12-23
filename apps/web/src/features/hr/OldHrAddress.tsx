import { Navigate, useLocation } from 'react-router-dom';

const PAYROLL_TABS: Record<string, string> = { structures: '/structures', components: '/components' };

/** Leads the addresses HR pages had inside Inventory to their new ones. Everything else after the question mark is kept. */
export function OldHrAddress() {
  const { pathname: address, search } = useLocation();
  const pathname = address.replace(/\/+$/, '');
  const params = new URLSearchParams(search);
  const record = pathname === '/employees' ? params.get('record') : null;
  if (record) return <Navigate to={`/hr/employees/${encodeURIComponent(record)}`} replace />;
  let to = `/hr${pathname}`;
  if (pathname === '/payroll') {
    // The tabs of the old payroll page have addresses of their own now.
    to += PAYROLL_TABS[params.get('tab') ?? (params.has('employee') ? 'structures' : '')] ?? '';
    params.delete('tab');
  }
  const rest = params.toString();
  return <Navigate to={rest ? `${to}?${rest}` : to} replace />;
}
