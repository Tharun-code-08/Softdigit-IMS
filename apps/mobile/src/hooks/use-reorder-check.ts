import { useRef, useState } from 'react';
import { router, type Href } from 'expo-router';
import { confirmAction } from '@/components/ConfirmSheet';
import { showToast } from '@/components/Toast';
import { useActionContext } from '@/hooks/use-actions';
import { checkReorderLevels, useRefreshMaterialRequests } from '@/hooks/use-material-requests';
import { useScreenOpen } from '@/hooks/use-screen-open';
import { useShopScope } from '@/hooks/use-shop-scope';
import { describeError } from '@/lib/errors';
import { isOnline } from '@/lib/network';
import { REORDER_UNKNOWN, reorderQuestion, reorderWords } from '@/lib/reorder-check';
import { classifySaveError, NOT_SENT_OFFLINE } from '@/lib/save-once';

const READ_MS = 6000;

/**
 * "Check stock levels": what the server does every night, now. Null for whoever may not, and with an older server, which would ask again for what is ordered already.
 * `shopId`: '' for every shop of the person. `shop`: its name, where there are several.
 */
export function useReorderCheck({ shopId, shop }: { shopId: string; shop?: string }): { run: () => Promise<void>; isRunning: boolean } | null {
  const { can, serverCan, isReadOnly } = useActionContext();
  const refreshRequests = useRefreshMaterialRequests();
  const isEvery = useShopScope().shops.length > 1 && shopId === '';
  const isHere = useScreenOpen();
  const [isRunning, setRunning] = useState(false);
  // A second quick tap comes before the button is drawn.
  const isBusy = useRef(false);
  async function run(): Promise<void> {
    if (isBusy.current) return;
    isBusy.current = true;
    let wasSent = false;
    try {
      if (!(await confirmAction(reorderQuestion({ shop, isEvery })))) return;
      if (!isOnline()) return showToast(NOT_SENT_OFFLINE, 'error', READ_MS);
      setRunning(true);
      wasSent = true;
      const { text, opens } = reorderWords(await checkReorderLevels(shopId));
      showToast(text, opens ? 'success' : 'info', READ_MS);
      if (opens && isHere()) router.push(`/material-requests/${opens}` as Href);
    } catch (error) {
      showToast(classifySaveError(error, false).end === 'refused' ? describeError(error).message : REORDER_UNKNOWN, 'error', READ_MS);
    } finally {
      // Also after a lost answer: the list says what became of it.
      if (wasSent) refreshRequests();
      isBusy.current = false;
      setRunning(false);
    }
  }
  return can('shop:write') && !isReadOnly && serverCan('order-low-stock') ? { run, isRunning } : null;
}
