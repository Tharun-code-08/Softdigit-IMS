import { router, type Href } from 'expo-router';
import { FilterChips } from '@/components/FilterChips';
import { useHrPermissionOn } from '@/hooks/use-hr-leave';
import { hrRouteFor } from '@/lib/hr/hr-links';
import { leaveTabs, type LeaveTab } from '@/lib/hr/leave-tabs';

/** The pages of leave beside each other. One takes the place of the other, so that going back leads out of leave. `shop`: what is chosen here stays chosen there. */
export function HrLeaveTabs({ tab, shop }: { tab: LeaveTab; shop?: string }) {
  const hasPermission = useHrPermissionOn() === true;
  function show(address: LeaveTab) {
    if (address === tab) return;
    const route = hrRouteFor(shop ? `${address}?shop=${shop}` : address);
    if (route) router.replace(route as Href);
  }
  return <FilterChips value={tab} onChange={(next) => show(next as LeaveTab)} options={leaveTabs(hasPermission).map(({ address, label }) => ({ value: address, label }))} />;
}
