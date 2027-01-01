import { router, Stack, type Href } from 'expo-router';
import { FilterChips } from '@/components/FilterChips';
import { HrAmountRow } from '@/components/hr/HrAmounts';
import { HrList } from '@/components/hr/HrList';
import { HrText } from '@/components/hr/HrParts';
import { HrTopButton } from '@/components/hr/HrTopButton';
import { EmptyState } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrAddress } from '@/hooks/use-hr-address';
import { useAdvances } from '@/hooks/use-hr-pay-owed';
import { usePayRights } from '@/hooks/use-hr-payroll';
import { useWholeList } from '@/hooks/use-whole-list';
import { advancePath } from '@/lib/hr/hr-pages';
import { openHrAddress, returnToHrAddress } from '@/lib/hr/open-page';
import { OWED_WORDS, rowText } from '@/lib/hr/owed-steps';
import { owedName } from '@/lib/hr/owed-text';
import type { OwedEntry } from '@/lib/hr/owed-types';
import { rupees } from '@/lib/hr/payroll-format';
import { offText } from '@/lib/hr/payroll-pages';

const GIVE_PAGE = '/hr/pay-advance-give' as Href;
const SHOWN = [{ value: 'open', label: 'Open' }, { value: 'all', label: 'All' }];
const idOf = ({ id }: OwedEntry) => id;

/** The new payroll was switched off since the page was opened. */
export function HrAdvancesOff() {
  const { title, body } = offText('advances');
  return <EmptyState icon="document-text-outline" title={title} message={body} actionLabel="Open payroll" onAction={() => returnToHrAddress('/hr/payroll')} />;
}

/** Advances, and what else people owe the company. `hasStarted`: before the first month nobody can say with which one the cuts begin. The website's payroll/owed/AdvancesPage. */
export function HrAdvances({ hasStarted }: { hasStarted: boolean }) {
  const { isOwner, changes } = usePayRights();
  // Somebody has to be chosen from the staff.
  const maySeePeople = useHrRights().holds('employee:read');
  const { asked, change } = useHrAddress({ show: ['all'] });
  const show = asked.show ?? 'open';
  const query = useAdvances(show);
  const list = useWholeList(query, query.data ?? [], idOf);
  const mayGive = changes && hasStarted && maySeePeople;
  return (
    <>
      <Stack.Screen options={{ headerRight: mayGive ? () => <HrTopButton label={OWED_WORDS.give} icon="add" onPress={() => router.push(GIVE_PAGE)} /> : undefined }} />
      {query.data === null ? <HrAdvancesOff /> : (
        <HrList
          list={list}
          about="what is owed"
          part={show}
          header={<HrText tone="muted">{OWED_WORDS.about}</HrText>}
          // Nobody else is told of everything, so for them the page does not say that nothing is owed.
          empty={{ icon: 'checkmark-circle-outline', title: isOwner ? OWED_WORDS.nobody : OWED_WORDS.nothingHere, message: OWED_WORDS.noneYet }}
          renderItem={(entry) => <EntryRow entry={entry} />}
        >
          <FilterChips value={show} onChange={(next) => change({ show: next === 'all' ? next : '' })} options={SHOWN} />
        </HrList>
      )}
    </>
  );
}

function EntryRow({ entry }: { entry: OwedEntry }) {
  const { id, employee, left } = entry;
  return (
    <HrAmountRow title={employee.name} about={employee.employeeCode} amount={rupees(left)} below="Still open" hint="Opens what happened to it" onPress={() => openHrAddress(advancePath(id))}>
      <HrText>{owedName(entry)}</HrText>
      <HrText tone="muted">{rowText(entry)}</HrText>
    </HrAmountRow>
  );
}
