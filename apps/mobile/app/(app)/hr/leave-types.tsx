import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { router, Stack, type Href } from 'expo-router';
import { HrYesNoField } from '@/components/hr/HrFields';
import { HrLeaveSwitch } from '@/components/hr/HrLeaveSwitch';
import { HrLeaveTabs } from '@/components/hr/HrLeaveTabs';
import { HrLeaveTypeSheet, type TypeAsking } from '@/components/hr/HrLeaveTypeSheets';
import { HrFoldedRow, HrList } from '@/components/hr/HrList';
import { HrLocked, HrText } from '@/components/hr/HrParts';
import { HrRefusalSheet } from '@/components/hr/HrRefusalSheet';
import { showToast } from '@/components/Toast';
import { Button, Screen } from '@/components/ui';
import { useHrAddress } from '@/hooks/use-hr-address';
import { useHrSender } from '@/hooks/use-hr-answers';
import { readLeaveType } from '@/hooks/use-hr-leave';
import { useHrRefusals } from '@/hooks/use-hr-refusals';
import { useHrLeaveTypes } from '@/hooks/use-hr-setup';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useWholeList } from '@/hooks/use-whole-list';
import { typeRulesPage } from '@/lib/hr/hr-pages';
import { LEAVE_CHANGES, updateTypeRequest } from '@/lib/hr/leave-requests';
import { TYPE_WORDS, typeActions, typeFacts, typeSummary, type TypeAction } from '@/lib/hr/leave-type-text';
import type { LeaveTypeFull } from '@/lib/hr/leave-types';
import { saveProblem } from '@/lib/hr/save-problem';
import { spacing } from '@/theme';

/** The leave types with their rules of today and those that are coming. They come before leave has a first day. */
export default function HrLeaveTypesScreen() {
  return (
    <Screen style={styles.screen}>
      <HrLeaveSwitch>{() => <Types />}</HrLeaveSwitch>
    </Screen>
  );
}

const ADDRESS = { archived: ['yes'] } as const;
const typeId = ({ id }: LeaveTypeFull) => id;

function Types() {
  const { asked, change } = useHrAddress(ADDRESS);
  const types = useHrLeaveTypes();
  const sender = useHrSender(LEAVE_CHANGES);
  const readOnly = useReadOnlyPlan();
  const { refusal, refuse, next } = useHrRefusals('Leave types');
  const [asking, setAsking] = useState<TypeAsking | null>(null);
  const showsArchived = asked.archived === 'yes';
  // Of all of them, as the switch for the archive stands above the rows, also when every type is in it.
  const all = useWholeList(types, types.data ?? [], typeId);
  const list = { ...all, rows: all.rows.filter(({ archived }) => showsArchived || !archived) };

  async function restore(type: LeaveTypeFull) {
    try {
      const sent = await sender.send<unknown>([type.id], updateTypeRequest(type, { archived: false }));
      if (sent) showToast(TYPE_WORDS.RESTORE.done);
    } catch (error) {
      refuse(type.name, saveProblem(error).window);
    }
  }
  function act(type: LeaveTypeFull, action: TypeAction) {
    if (action.what === 'RULES') router.push(typeRulesPage(type.id));
    else if (action.what === 'RESTORE') void restore(type);
    else if (action.what === 'TAKE_BACK') setAsking({ what: 'TAKE_BACK', type, rules: action.rules });
    else setAsking({ what: action.what, type });
  }

  return (
    <>
      <Stack.Screen options={{ headerRight: readOnly ? undefined : () => <Button label="Add" icon="add" size="sm" fullWidth={false} accessibilityLabel="Add leave type" onPress={() => router.push('/hr/leave-type-new' as Href)} /> }} />
      <HrLeaveTabs tab="/hr/leave/types" />
      <HrList
        list={list}
        about="the leave types"
        part={String(showsArchived)}
        header={
          <View style={styles.header}>
            <HrText tone="muted">How many days each type gives, and when. No rule can be below the law.</HrText>
            {readOnly ? <HrLocked>Your workspace is read-only, so these rules cannot be changed.</HrLocked> : null}
            {all.rows.some(({ archived }) => archived) ? <HrYesNoField label="Show archived leave types" value={showsArchived} onChange={(on) => change({ archived: on ? 'yes' : '' })} /> : null}
          </View>
        }
        empty={{ icon: 'sunny-outline', title: 'There is no leave type', message: 'Add the first one.' }}
        renderItem={(type) => (
          <HrFoldedRow title={type.name} text={typeSummary(type).join('\n')} statuses={type.archived ? ['archived'] : []} facts={typeFacts(type)}>
            {readOnly ? null : typeActions(type).map((action) => (
              <Button
                key={action.label}
                label={action.label}
                variant={action.what === 'ARCHIVE' ? 'danger' : 'secondary'}
                size="sm"
                fullWidth={false}
                disabled={sender.isBusy(type.id)}
                accessibilityLabel={`${action.label}: ${type.name}`}
                onPress={() => act(type, action)}
              />
            ))}
          </HrFoldedRow>
        )}
      />
      {asking ? <HrLeaveTypeSheet asking={asking} read={(type) => readLeaveType(types, type)} sender={sender} onClose={() => setAsking(null)} /> : null}
      {refusal && !asking ? <HrRefusalSheet refusal={refusal} onClose={next} /> : null}
    </>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
  header: { gap: spacing.sm },
});
