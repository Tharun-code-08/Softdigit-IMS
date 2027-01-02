import type { ReactNode } from 'react';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { PermissionGate } from '@/components/PermissionGate';
import { Unavailable } from '@/components/Unavailable';
import { Screen } from '@/components/ui';
import { useMobileConfig } from '@/hooks/use-mobile-config';
import { isClosedToAll } from '@/lib/apps/resolve';
import { moduleBlockedMessage } from '@/lib/auth/access-state';
import { serverCan } from '@/lib/server-can';

/**
 * In front of the pages of cash expenses. They are for whoever may write a supplier bill, also for somebody who may not read the books: so the page itself says it when
 * accounting is switched off or not in the plan, and when an older server does not know them.
 */
export function ExpenseGate({ children }: { children: ReactNode }) {
  const { data: config, isLoading } = useMobileConfig({ passive: true });
  const books = config?.modules.accounting;
  function page(): ReactNode {
    if (books && isClosedToAll(books)) return <Unavailable icon="calculator-outline" title={books.blockedBy === 'plan' ? 'Not in your plan' : 'Accounting is switched off'} message={moduleBlockedMessage(books)} />;
    if (serverCan(config, 'cash-expense')) return children;
    if (isLoading) return <Screen><DetailSkeleton /></Screen>;
    return <Unavailable icon="wallet-outline" message="Cash expenses are on the website for now, as journal entries in Accounting." />;
  }
  return <PermissionGate permission={['shop:write', 'billing:write']}>{page()}</PermissionGate>;
}
