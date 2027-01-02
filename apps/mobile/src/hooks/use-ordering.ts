import { useRef } from 'react';
import { router, type Href } from 'expo-router';
import { useCanMake } from '@/hooks/use-apps';
import { useCompanyFields } from '@/hooks/use-company-fields';
import { useServerCan } from '@/hooks/use-server-can';
import { websiteOnly } from '@/lib/company-fields';
import { leaveSeed, type OrderSeed, type SeededForm } from '@/lib/order-seed';

const PAGES: Record<SeededForm, Href> = { order: '/purchase-orders/new' as Href, request: '/material-requests/new' as Href };
const SECOND_TAP_MS = 1000;

/**
 * Ordering what is low, or asking for it where the role cannot order: which of the two this person may, and the form of it, filled in (lib/order-seed). Only with a
 * server that refuses to order something twice.
 */
export function useOrdering() {
  const isOnce = useServerCan('order-once');
  const company = useCompanyFields('purchase-orders');
  const mayOrder = useCanMake('purchase-orders');
  const mayAsk = useCanMake('material-requests');
  const openedAt = useRef(0);
  return {
    canOrder: isOnce && mayOrder && websiteOnly(company, 'purchase-orders') === null,
    canAsk: isOnce && mayAsk,
    /** Answers false to a second quick tap. */
    open: (form: SeededForm, seed: OrderSeed): boolean => {
      const now = Date.now();
      if (now - openedAt.current < SECOND_TAP_MS) return false;
      openedAt.current = now;
      leaveSeed(form, seed);
      router.navigate(PAGES[form]);
      return true;
    },
  };
}
