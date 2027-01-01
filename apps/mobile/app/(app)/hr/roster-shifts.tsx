import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { Stack } from 'expo-router';
import { HrAttendanceOnly } from '@/components/hr/HrAttendanceOnly';
import { HrYesNoField } from '@/components/hr/HrFields';
import { HrFoldedRow, HrList } from '@/components/hr/HrList';
import { HrText } from '@/components/hr/HrParts';
import { HrRefusalSheet } from '@/components/hr/HrRefusalSheet';
import { HrRosterTabs } from '@/components/hr/HrRosterTabs';
import { HrAddShiftSheet, HrRenameShiftSheet, HrShiftTimesSheet, HrTakeBackTimesSheet } from '@/components/hr/HrShiftSheets';
import { HrTopButton } from '@/components/hr/HrTopButton';
import { showToast } from '@/components/Toast';
import { Button, Screen } from '@/components/ui';
import { useHrAddress } from '@/hooks/use-hr-address';
import { useHrSender } from '@/hooks/use-hr-answers';
import { useHrRefusals, useRest } from '@/hooks/use-hr-refusals';
import { SETUP_CHANGES, useHrMayPlan, useHrShifts } from '@/hooks/use-hr-roster';
import { useWholeList } from '@/hooks/use-whole-list';
import { ID } from '@/lib/hr/address';
import { companyToday } from '@/lib/hr/clock';
import type { Shift } from '@/lib/hr/roster-types';
import { SHIFT_WORDS } from '@/lib/hr/roster-words';
import { saveProblem } from '@/lib/hr/save-problem';
import { archiveShiftRequest } from '@/lib/hr/shift-form';
import { comingOf, shiftFacts, shiftLines, shortDay, type ComingVersion } from '@/lib/hr/shift-text';

/** The shifts of the company with their times. `edit=new` opens the window for a new one, and `edit=<id>` the one that renames a shift. `archived=yes`: also those in the archive. */
export default function HrShiftsScreen() {
  return (
    <Screen style={styles.screen}>
      <HrAttendanceOnly forReaders>
        <Shifts />
      </HrAttendanceOnly>
    </Screen>
  );
}

const shiftId = ({ id }: Shift) => id;

function Shifts() {
  const today = companyToday();
  const { mayPlan } = useHrMayPlan();
  const { asked, change } = useHrAddress({ edit: ID, archived: ['yes'] }, ['edit', 'archived']);
  const shifts = useHrShifts();
  const sender = useHrSender(SETUP_CHANGES);
  const [changing, setChanging] = useState<Shift | null>(null);
  const [takingBack, setTakingBack] = useState<{ shift: Shift; version: ComingVersion } | null>(null);

  const all = shifts.data ?? [];
  const rows = all.filter(({ archived }) => asked.archived || !archived);
  const list = useWholeList(shifts, rows, shiftId);
  const { refusal, refuse, next } = useHrRefusals('Shifts');
  const { rest, isResting } = useRest(shifts.data);
  const renaming = mayPlan ? all.find(({ id }) => id === asked.edit) : undefined;
  const edit = (id: string) => change({ edit: id });
  const isAdding = asked.edit === 'new' && mayPlan;
  const hasWindow = isAdding || renaming !== undefined || changing !== null || takingBack !== null;

  async function setArchived(shift: Shift, archived: boolean) {
    if (isResting()) return;
    try {
      if (await sender.send([shift.id], archiveShiftRequest(shift, archived))) showToast(archived ? 'Shift archived' : 'Shift restored');
    } catch (error) {
      refuse(shift.name, saveProblem(error).window);
    }
  }

  return (
    <>
      <Stack.Screen options={{ headerRight: mayPlan ? () => <HrTopButton label="Add shift" icon="add" onPress={() => edit('new')} /> : undefined }} />
      <HrRosterTabs tab="/hr/roster/shifts" />
      <HrList
        list={list}
        part={asked.archived ?? ''}
        about="the shifts"
        header={<HrText tone="muted">{SHIFT_WORDS.about}</HrText>}
        empty={{ icon: 'time-outline', title: all.length > 0 ? SHIFT_WORDS.noneInUse : SHIFT_WORDS.none, message: mayPlan ? SHIFT_WORDS.addOne : SHIFT_WORDS.listedHere }}
        renderItem={(shift) => (
          <HrFoldedRow title={shift.name} text={shiftLines(shift, today).join('\n')} statuses={shift.archived ? ['archived'] : []} facts={shiftFacts(shift)}>
            {mayPlan ? (
              <>
                <Button label="Edit" icon="create-outline" variant="secondary" size="sm" fullWidth={false} accessibilityLabel={`Edit ${shift.name}`} onPress={() => edit(shift.id)} />
                {/* A shift in the archive cannot get new times. */}
                {shift.archived ? null : <Button label={SHIFT_WORDS.changeTimes} icon="time-outline" variant="secondary" size="sm" fullWidth={false} accessibilityLabel={`Change the times of ${shift.name}`} onPress={() => setChanging(shift)} />}
                {shift.archived ? null : comingOf(shift).map((version) => (
                  <Button key={version.id} label={`Take back the change from ${shortDay(version.validFrom, today)}`} variant="secondary" size="sm" fullWidth={false} accessibilityLabel={`Take back the change of ${shift.name} from ${shortDay(version.validFrom, today)}`} onPress={() => setTakingBack({ shift, version })} />
                ))}
                <Button label={shift.archived ? 'Restore' : 'Archive'} variant="ghost" size="sm" fullWidth={false} disabled={sender.isBusy(shift.id)} accessibilityLabel={`${shift.archived ? 'Restore' : 'Archive'} ${shift.name}`} onPress={() => void setArchived(shift, !shift.archived)} />
              </>
            ) : null}
          </HrFoldedRow>
        )}
      >
        {all.some(({ archived }) => archived) ? <HrYesNoField label={SHIFT_WORDS.showArchived} value={asked.archived !== undefined} onChange={(isOn) => change({ archived: isOn ? 'yes' : '' })} /> : null}
      </HrList>
      {isAdding ? <HrAddShiftSheet sender={sender} onClose={() => edit('')} /> : null}
      {renaming ? <HrRenameShiftSheet key={renaming.id} shift={renaming} sender={sender} onClose={() => edit('')} /> : null}
      {mayPlan && changing ? <HrShiftTimesSheet shift={changing} sender={sender} onClose={() => setChanging(null)} /> : null}
      {mayPlan && takingBack ? <HrTakeBackTimesSheet {...takingBack} sender={sender} onClose={() => setTakingBack(null)} /> : null}
      {/* After the window that is open. */}
      {refusal && !hasWindow ? <HrRefusalSheet refusal={refusal} onClose={() => { rest(); next(); }} /> : null}
    </>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
});
