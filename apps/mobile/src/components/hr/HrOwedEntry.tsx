import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Stack } from 'expo-router';
import { DetailField } from '@/components/DetailField';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { HrAdvancesOff } from '@/components/hr/HrAdvances';
import { HrRow } from '@/components/hr/HrLinks';
import { HrCloseSheet, HrPaidBackSheet, HrPlanSheet, HrTakeBackMoveSheet } from '@/components/hr/HrOwedSheets';
import { HrButtons, HrItem, HrLocked, HrNotUpToDate, HrSection, HrText } from '@/components/hr/HrParts';
import { HrPayScroll } from '@/components/hr/HrPayScroll';
import { HrSheetText } from '@/components/hr/HrSheet';
import { Button, EmptyState } from '@/components/ui';
import { useHrSender } from '@/hooks/use-hr-answers';
import { useOwedEntry } from '@/hooks/use-hr-pay-owed';
import { useHrRuns, usePayRights } from '@/hooks/use-hr-payroll';
import { useSentTries } from '@/hooks/use-sent-tries';
import { getApiErrorMessage } from '@/lib/api-error';
import { PAYROLL_CHANGES } from '@/lib/hr/hr-keys';
import { ADVANCES_PATH } from '@/lib/hr/hr-pages';
import { returnToHrAddress } from '@/lib/hr/open-page';
import { inReviewText, isInReview, moveNotes, OWED_STEPS, OWED_WORDS, owedFacts, owedSteps, runOfMovePath, takenByText, type OwedStep } from '@/lib/hr/owed-steps';
import { moveText, owedName } from '@/lib/hr/owed-text';
import type { OwedEntry, OwedMove } from '@/lib/hr/owed-types';
import { rupees } from '@/lib/hr/payroll-format';
import { colors, spacing, typography } from '@/theme';

/** The window over the page, with the entry as it was when it opened. Here and not beside its line, which can be gone by the time of the answer. */
type OpenWindow = { opened: OwedEntry } & ({ step: OwedStep } | { move: OwedMove });

const Gone = () => (
  <>
    {/* In place of the name that stood there. */}
    <Stack.Screen options={{ title: 'Advance' }} />
    <EmptyState icon="document-text-outline" title={OWED_WORDS.gone} message="Look at the list of advances." actionLabel="Open advances" onAction={() => returnToHrAddress(ADVANCES_PATH)} />
  </>
);

/** One advance, or something else that is owed: what is still open, how it is planned, and everything that happened to it. The website's payroll/owed/OwedDrawer. */
export function HrOwedEntry({ id }: { id: string }) {
  const { query, entry, isMissing, isGone } = useOwedEntry(id);
  const { isOwner, changes, readOnly, isOwn } = usePayRights();
  // For an older server: what is taken does not say there how far its run is. Without the list it is said as before.
  const runs = useHrRuns('ALL').data ?? [];
  const sender = useHrSender(PAYROLL_CHANGES);
  const tries = useSentTries();
  const [open, setOpen] = useState<OpenWindow | null>(null);

  if (query.data === null) return <HrAdvancesOff />;
  if (query.data === undefined || (isMissing && !isGone)) {
    return query.isError && !query.isFetching ? <ErrorState message={getApiErrorMessage(query.error, 'Could not load what is owed.')} onRetry={() => void query.refetch()} /> : <DetailSkeleton />;
  }
  // The Owner may have hidden the pay meanwhile. So for everybody else what stood here goes too.
  if (!entry || (isGone && !isOwner)) return <Gone />;

  const { employee, reason, moves } = entry;
  const mayChange = entry.mayChange && !isGone && !readOnly;
  // Both of them need the numbers that come after the last change.
  const disabled = sender.busy || query.isRefetchError;
  const taken = isGone ? null : takenByText(entry);
  const inReview = mayChange ? inReviewText(entry, runs) : null;
  const shared = { entry, sender, tries, onClose: () => setOpen(null) };
  return (
    <HrPayScroll>
      <Stack.Screen options={{ title: employee.name }} />
      <HrNotUpToDate query={query} />
      {isGone ? <HrSection warning><HrText tone="strong">{OWED_WORDS.gone}</HrText><HrText>{OWED_WORDS.before}</HrText></HrSection> : null}
      {changes && !entry.mayChange && isOwn(employee.id) ? <HrLocked>{OWED_WORDS.ownerOnly}</HrLocked> : null}
      {entry.mayChange && readOnly ? <HrLocked>Your workspace is read-only, so nothing can be changed here.</HrLocked> : null}
      {taken?.title ? <HrSection title={taken.title} warning><HrText>{taken.text}</HrText></HrSection> : null}

      {/* The bar on top cuts a long name off. */}
      <HrSection title={employee.name}>
        <HrText tone="muted">{`${employee.employeeCode}, ${owedName(entry)}`}</HrText>
        {owedFacts(entry).map(([label, value]) => <DetailField key={label} label={label} value={value} />)}
        {taken && !taken.title ? <HrText tone="muted">{taken.text}</HrText> : null}
        {reason ? <HrText>{`Reason: ${reason}`}</HrText> : null}
        {inReview ? <HrSheetText tone="warning">{inReview}</HrSheetText> : null}
        <Steps steps={owedSteps(entry, mayChange)} disabled={disabled} onStep={(step) => setOpen({ opened: entry, step })} />
      </HrSection>

      <HrSection title={OWED_WORDS.moves}>
        {moves.length === 0 ? <HrText tone="muted">{OWED_WORDS.noMoves}</HrText> : null}
        {moves.map((move, index) => <Move key={move.id ?? `run ${index}`} move={move} name={moveText(move, isInReview(move, runs))} first={index === 0} disabled={disabled} onTakeBack={mayChange && move.id && !move.takenBack ? () => setOpen({ opened: entry, move }) : undefined} />)}
      </HrSection>

      {open && 'move' in open ? <HrTakeBackMoveSheet {...shared} opened={open.opened} move={open.move} /> : null}
      {open && 'step' in open ? <StepSheet {...shared} opened={open.opened} step={open.step} /> : null}
    </HrPayScroll>
  );
}

function StepSheet({ step, ...shared }: { step: OwedStep } & Parameters<typeof HrPaidBackSheet>[0]) {
  if (step === 'PAID_BACK') return <HrPaidBackSheet {...shared} />;
  if (step === 'GIVEN_UP' || step === 'MISTAKE') return <HrCloseSheet {...shared} as={step} />;
  return <HrPlanSheet {...shared} skips={step === 'SKIP'} />;
}

/** The first one is what happens most. */
function Steps({ steps, disabled, onStep }: { steps: readonly OwedStep[]; disabled: boolean; onStep: (step: OwedStep) => void }) {
  if (steps.length === 0) return null;
  return <HrButtons>{steps.map((step, index) => <Button key={step} label={OWED_STEPS[step]} variant={index === 0 ? 'primary' : 'secondary'} size="sm" fullWidth={false} disabled={disabled} onPress={() => onStep(step)} />)}</HrButtons>;
}

/** `onTakeBack` is left out for what a run took, and for whoever may only look. */
function Move({ move, name, first, disabled, onTakeBack }: { move: OwedMove; name: string; first: boolean; disabled: boolean; onTakeBack?: () => void }) {
  return (
    <HrItem first={first}>
      <View style={styles.line} accessible>
        <View style={styles.words}>
          <HrText tone="strong">{name}</HrText>
          {moveNotes(move).map((text) => <HrText key={text} tone="muted">{text}</HrText>)}
        </View>
        <Text style={[styles.amount, move.takenBack ? styles.off : null]}>{rupees(move.amount)}</Text>
      </View>
      {move.run ? <HrRow title="Open the run" to={runOfMovePath(move.run)} /> : null}
      {onTakeBack ? <HrButtons><Button label="Take back" variant="secondary" size="sm" fullWidth={false} disabled={disabled} accessibilityLabel={`Take back: ${name}`} onPress={onTakeBack} /></HrButtons> : null}
    </HrItem>
  );
}

const styles = StyleSheet.create({
  // With large text the amount goes below the words instead of squeezing them.
  line: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: spacing.md, rowGap: 2 },
  words: { flexGrow: 1, flexShrink: 1, flexBasis: 160, gap: 2 },
  amount: { marginLeft: 'auto', fontSize: typography.size.base, lineHeight: 20, fontWeight: '600', color: colors.text, textAlign: 'right' },
  // It does not count any more, as the line beside it says.
  off: { color: colors.muted, textDecorationLine: 'line-through' },
});
