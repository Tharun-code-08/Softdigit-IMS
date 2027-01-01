import { router, useIsFocused, type Href } from 'expo-router';
import { FilterChips } from '@/components/FilterChips';
import { useAskedMonth, useChangesWait, useCovers, usePayChanges, usePayRights } from '@/hooks/use-hr-payroll';
import { hrRouteFor } from '@/lib/hr/hr-links';
import { openHrAddress } from '@/lib/hr/open-page';
import type { PaySetup } from '@/lib/hr/pay-types';
import { keepsTabs, payrollTabs, tabChips, type PayrollTab } from '@/lib/hr/payroll-pages';

/**
 * The pages of payroll beside each other, as on the website. HrPayrollGate puts them over a page. `setup`: null in a company without the new
 * payroll, which has other tabs. Nothing is asked behind another page.
 */
export function HrPayrollTabs({ tab, setup }: { tab: PayrollTab; setup: PaySetup | null }) {
  const { isOwner, isOwnerOrHr } = usePayRights();
  const hasNew = setup !== null;
  const asks = useIsFocused() && hasNew;
  const { asked: month } = useAskedMonth(setup?.firstMonth ?? null);
  const openCovers = useCovers({ month, onlyOpen: true }, asks && isOwnerOrHr).data?.open ?? 0;
  const waiting = usePayChanges(asks && isOwner).data?.length ?? 0;
  const changesWait = useChangesWait(hasNew && isOwner);
  const tabs = payrollTabs({ hasNew, isOwner, changesWait, waiting, openCovers, month });

  /** One takes the place of the other, so that going back leads out of payroll. */
  function show(next: string) {
    const chosen = tabs.find((one) => one.tab === next);
    if (!chosen || chosen.tab === tab) return;
    const route = hrRouteFor(chosen.to);
    if (route && keepsTabs(chosen.tab)) router.replace(route as Href);
    else openHrAddress(chosen.to);
  }
  return <FilterChips value={tab} onChange={show} options={tabChips(tabs)} keepsChosenInView />;
}
