import { useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { Stack } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { HrDayPanel } from '@/components/hr/HrDayPanel';
import { HrDayWindow } from '@/components/hr/HrDayWindow';
import { HrNoScreenshots, HrNotUpToDate } from '@/components/hr/HrParts';
import { HrRefusalSheet } from '@/components/hr/HrRefusalSheet';
import { showToast } from '@/components/Toast';
import { Button, Screen } from '@/components/ui';
import { useHrSender } from '@/hooks/use-hr-answers';
import { useHrPersonDay } from '@/hooks/use-hr-day';
import { useHrRefusals, useRest } from '@/hooks/use-hr-refusals';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { getApiErrorMessage } from '@/lib/api-error';
import { confirmEnds, decideRequest, outcomeOf, type HrRequest } from '@/lib/hr/answer-request';
import type { DayRef, PersonDay } from '@/lib/hr/attendance-types';
import { formatDay } from '@/lib/hr/dates';
import type { DayAsk } from '@/lib/hr/day-panel';
import { keepCorrectionRequest } from '@/lib/hr/day-requests';
import { isWithoutResult, punchName } from '@/lib/hr/day-text';
import { saveProblem } from '@/lib/hr/save-problem';
import { colors, spacing } from '@/theme';

/** One thing at a time is sent about a day, whatever it is. */
const THE_DAY = 'day';

/** One day of one person, with everything the Owner and HR do about it. */
export function HrDay({ employeeId, date }: DayRef) {
  const query = useHrPersonDay({ employeeId, date });
  const person = query.data;
  const readOnly = useReadOnlyPlan();
  const insets = useSafeAreaInsets();
  const sender = useHrSender();
  const { refusal, refuse, next } = useHrRefusals('Attendance');
  const { rest, isResting } = useRest(query.data);
  /** The window over the page, with the day as it was when it opened. */
  const [asking, setAsking] = useState<{ ask: DayAsk; person: PersonDay } | null>(null);

  // A result and times are for a day that has come and on which attendance has started.
  const mayCorrect = !!person && person.canChange && !readOnly && !isWithoutResult(person.day);
  const isLeaveAllDay = !!person?.day.leave?.first && !!person.day.leave.second;
  const busy = sender.busy;

  async function send(request: HrRequest, done: string) {
    if (isResting()) return;
    const about = person ? `${person.name}, ${formatDay(date)}` : formatDay(date);
    try {
      const sent = await sender.send<unknown>([THE_DAY], request);
      if (!sent) return;
      // An answer with a line for the day can still say that it was not done.
      const { problem } = outcomeOf(request, sent.data);
      if (problem === null) showToast(done);
      else refuse(about, problem);
    } catch (error) {
      refuse(about, saveProblem(error).window);
    }
  }

  const open = (ask: DayAsk) => person && setAsking({ ask, person });
  function close() {
    rest();
    setAsking(null);
  }

  return (
    <Screen
      style={styles.screen}
      // The windows have fields of their own.
      resetKey={asking !== null}
      footer={
        mayCorrect ? (
          <View style={styles.footer}>
            {isLeaveAllDay ? null : <View style={styles.button}><Button label="Change result" variant="secondary" size="sm" disabled={busy} onPress={() => open({ what: 'RESULT' })} /></View>}
            <View style={styles.button}><Button label="Enter by hand" icon="create-outline" size="sm" disabled={busy} onPress={() => open({ what: 'TIMES' })} /></View>
          </View>
        ) : null
      }
    >
      <Stack.Screen options={{ title: person?.name ?? 'One day' }} />
      {/* The windows of this page show photos of the staff. */}
      {person?.mayOpenPhotos ? <HrNoScreenshots /> : null}
      {!person ? (
        query.isError ? <ErrorState message={getApiErrorMessage(query.error, 'Could not load this day.')} onRetry={() => void query.refetch()} /> : <DetailSkeleton />
      ) : (
        <ScrollView contentContainerStyle={[styles.content, { paddingBottom: spacing.xl + (mayCorrect ? 0 : insets.bottom) }]} refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} tintColor={colors.primary} />}>
          <HrNotUpToDate query={query} />
          <HrDayPanel
            person={person}
            mayChange={!readOnly}
            busy={busy}
            onAsk={open}
            onAccept={(punch) => void send(decideRequest([punch.id], true, { undecided: !punch.decision }), `The ${punchName(punch)} is accepted`)}
            onConfirmEnd={(time) => void send(confirmEnds([{ employeeId, date, time }]), 'Time confirmed')}
            onKeepCorrection={({ id }) => void send(keepCorrectionRequest(id, person.seen), 'The correction stays')}
            onRefused={refuse}
          />
        </ScrollView>
      )}
      {asking ? <HrDayWindow ask={asking.ask} person={asking.person} sendAs={THE_DAY} sender={sender} onClose={close} /> : null}
      {/* After the window that is open, or what is typed there would be lost. */}
      {refusal && !asking ? <HrRefusalSheet refusal={refusal} onClose={() => { rest(); next(); }} /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 0 },
  content: { padding: spacing.base, gap: spacing.md },
  footer: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  button: { flexGrow: 1, flexBasis: 150 },
});
