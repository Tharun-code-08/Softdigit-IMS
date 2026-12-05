import { useEffect } from 'react';
import { Navigate } from 'react-router-dom';
import { useSupportStore } from '@/lib/support-store';

/**
 * `/support`: where a "SoftDigit support replied" notification points (the phone opens its support screen from the
 * same link). The web chat is a panel, so this opens it over Help & Support.
 */
export function OpenSupportRoute() {
  const setOpen = useSupportStore((s) => s.setOpen);
  useEffect(() => setOpen(true), [setOpen]);
  return <Navigate to="/help" replace />;
}
