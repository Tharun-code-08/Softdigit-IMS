import { router, type Href } from 'expo-router';
import { FilterChips } from '@/components/FilterChips';
import { HrLocked } from '@/components/hr/HrParts';
import { useHrMayPlan } from '@/hooks/use-hr-roster';
import { hrRouteFor } from '@/lib/hr/hr-links';
import { ROSTER_TABS, ROSTER_WORDS, type RosterTab } from '@/lib/hr/roster-words';

/** The pages of the roster beside each other, and why somebody cannot change them. One takes the place of the other, so that going back leads out of them. */
export function HrRosterTabs({ tab }: { tab: RosterTab }) {
  const { isToldWhy } = useHrMayPlan();
  function show(address: string) {
    const route = address === tab ? null : hrRouteFor(address);
    if (route) router.replace(route as Href);
  }
  return (
    <>
      <FilterChips value={tab} onChange={show} options={ROSTER_TABS.map(({ address, label }) => ({ value: address, label }))} />
      {isToldWhy ? <HrLocked>{ROSTER_WORDS.onlyOwnerAndHr}</HrLocked> : null}
    </>
  );
}
