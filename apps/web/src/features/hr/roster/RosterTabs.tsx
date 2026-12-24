import { Note } from '../ui/basics';
import { TabLinks } from '../ui/page';
import { useMayPlan } from './use-may-plan';

const TABS = [
  { label: 'Roster', to: '/hr/roster' },
  { label: 'Shifts', to: '/hr/roster/shifts' },
  { label: 'Holidays', to: '/hr/roster/holidays' },
  { label: 'Shops and check-in rules', to: '/hr/roster/shops' },
];

export function RosterTabs() {
  const { isToldWhy } = useMayPlan();
  return (
    <>
      <TabLinks label="Shifts and roster" tabs={TABS} />
      {isToldWhy && <Note icon="lock">Only the Owner and HR can change this.</Note>}
    </>
  );
}
