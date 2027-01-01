import { useRef, useState } from 'react';
import { router, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { showToast } from '@/components/Toast';
import { useAccountingAccess } from '@/hooks/use-party-money';
import { readPayment } from '@/hooks/use-payments';
import { useScreenOpen } from '@/hooks/use-screen-open';
import { describeError } from '@/lib/errors';
import type { PaymentSide } from '@/lib/payment-form';
import { paymentKeys } from '@/lib/query-keys';

/**
 * Opens a payment out of a list that does not say what it is, such as a statement: one that was recorded on a bill, or a payment entry
 * of the books. It is looked for first, so that nobody comes to a page that finds nothing. `opening`: the one that is looked for.
 */
export function useOpenPayment(side: PaymentSide): { opening: string | null; open: (id: string) => Promise<void> } {
  const queryClient = useQueryClient();
  const { accountingRead } = useAccountingAccess();
  const screenOpen = useScreenOpen();
  const isBusy = useRef(false);
  const [opening, setOpening] = useState<string | null>(null);

  async function open(id: string): Promise<void> {
    if (isBusy.current) return;
    isBusy.current = true;
    setOpening(id);
    try {
      await queryClient.fetchQuery({ queryKey: paymentKeys.detail(side, id), queryFn: () => readPayment(side, id) });
      if (screenOpen()) router.push(`/${side === 'customer' ? 'payments' : 'supplier-payments'}/${id}` as Href);
    } catch (error) {
      const { status, message } = describeError(error);
      if (status !== 404) showToast(message, 'error');
      else if (!accountingRead) showToast('This payment was made by a payment entry. See it on the website.', 'info');
      else if (screenOpen()) router.push(`/payment-entries/${id}` as Href);
    } finally {
      isBusy.current = false;
      setOpening(null);
    }
  }
  return { opening, open };
}
