import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { Stack } from 'expo-router';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { HrFoldedRow } from '@/components/hr/HrList';
import { HrLocked, HrNotUpToDate, HrText } from '@/components/hr/HrParts';
import { HrAddPartSheet, HrArchivePartSheet, HrPartKindSheet, HrRenamePartSheet } from '@/components/hr/HrPartSheets';
import { HrPayrollGate } from '@/components/hr/HrPayrollGate';
import { HrPayScroll } from '@/components/hr/HrPayScroll';
import { HrRefusalSheet } from '@/components/hr/HrRefusalSheet';
import { showToast } from '@/components/Toast';
import { Button, EmptyState, Screen } from '@/components/ui';
import { useHrSender } from '@/hooks/use-hr-answers';
import { usePayParts, usePayRights } from '@/hooks/use-hr-payroll';
import { useHrRefusals } from '@/hooks/use-hr-refusals';
import { getApiErrorMessage } from '@/lib/api-error';
import { describeError } from '@/lib/errors';
import { PAYROLL_CHANGES } from '@/lib/hr/hr-keys';
import { employeeCountOf, PART_NOTES, PART_WORDS, partGroups, partRow, switchRequest, wordsFor } from '@/lib/hr/part-form';
import type { PayPart } from '@/lib/hr/pay-types';
import { saveProblem } from '@/lib/hr/save-problem';

/** The earnings and deductions that pay can have. In a company without the new payroll they are its components, without a kind. */
export default function HrPayPartsScreen() {
  return (
    <Screen style={styles.screen}>
      <HrPayrollGate page="parts">{(setup) => <Parts hasKinds={setup !== null} />}</HrPayrollGate>
    </Screen>
  );
}

type Open = { what: 'ADD' } | { what: 'KIND' | 'RENAME'; part: PayPart } | { what: 'ARCHIVE'; part: PayPart; employeeCount: number | null };

function Parts({ hasKinds }: { hasKinds: boolean }) {
  const { changes, readOnly } = usePayRights();
  const query = usePayParts();
  const sender = useHrSender(PAYROLL_CHANGES);
  const words = wordsFor(hasKinds);
  const title = PART_WORDS.title[words];
  const { refusal, refuse, next } = useHrRefusals(title);
  const [open, setOpen] = useState<Open | null>(null);
  const close = () => setOpen(null);
  const { data: parts } = query;

  async function setInArchive(part: PayPart) {
    try {
      if (await sender.send<PayPart>([part.id], switchRequest(part))) showToast(part.isActive ? PART_WORDS.archived : PART_WORDS.restored);
    } catch (error) {
      if (part.isActive && describeError(error).code === 'COMPONENT_IN_USE') setOpen({ what: 'ARCHIVE', part, employeeCount: employeeCountOf(error) });
      else refuse(part.name, saveProblem(error).window);
    }
  }

  return (
    <>
      <Stack.Screen options={{ title }} />
      <HrPayScroll>
        <HrText tone="muted">{PART_WORDS.about}</HrText>
        {readOnly ? <HrLocked>Your workspace is read-only, so nothing can be changed here.</HrLocked> : null}
        <HrNotUpToDate query={query} />
        {changes && parts ? <Button label={PART_WORDS.add[words]} icon="add" disabled={sender.busy} onPress={() => setOpen({ what: 'ADD' })} /> : null}
        {!parts ? (query.isError ? <ErrorState message={getApiErrorMessage(query.error, 'Could not load the pay parts.')} onRetry={() => void query.refetch()} /> : <DetailSkeleton />) : null}
        {parts?.length === 0 ? <EmptyState icon="document-text-outline" title={PART_WORDS.none[words]} message={changes ? PART_NOTES.addSome : PART_WORDS.listed} /> : null}
        {partGroups(parts ?? []).flatMap((group) => [
          <HrText key={group.title} tone="strong">{group.title}</HrText>,
          ...group.parts.map((part) => (
            <PartRow
              key={part.id}
              part={part}
              parts={parts ?? []}
              hasKinds={hasKinds}
              mayChange={changes}
              busy={sender.busy}
              sending={sender.isBusy(part.id)}
              onOpen={(what) => setOpen({ what, part })}
              onSwitch={() => void setInArchive(part)}
            />
          )),
        ])}
      </HrPayScroll>
      {open?.what === 'ADD' ? <HrAddPartSheet parts={parts ?? []} hasKinds={hasKinds} sender={sender} onClose={close} /> : null}
      {open?.what === 'KIND' ? <HrPartKindSheet part={open.part} query={query} sender={sender} onClose={close} /> : null}
      {open?.what === 'RENAME' ? <HrRenamePartSheet part={open.part} sender={sender} onClose={close} /> : null}
      {open?.what === 'ARCHIVE' ? <HrArchivePartSheet part={open.part} employeeCount={open.employeeCount} sender={sender} onClose={close} /> : null}
      {refusal && !open ? <HrRefusalSheet refusal={refusal} onClose={next} /> : null}
    </>
  );
}

type RowProps = { part: PayPart; parts: readonly PayPart[]; hasKinds: boolean; mayChange: boolean; busy: boolean; sending: boolean; onOpen: (what: 'KIND' | 'RENAME') => void; onSwitch: () => void };

function PartRow({ part, parts, hasKinds, mayChange, busy, sending, onOpen, onSwitch }: RowProps) {
  const { name, kind, isActive } = part;
  const { text, facts } = partRow(part, parts, hasKinds);
  const small = { variant: 'secondary', size: 'sm', fullWidth: false } as const;
  return (
    <HrFoldedRow title={name} text={text} facts={facts} statuses={[...(isActive ? [] : (['archived'] as const)), ...(hasKinds && isActive && !kind ? (['setup-missing'] as const) : [])]}>
      {mayChange ? (
        <>
          {hasKinds ? <Button label={kind ? 'Change the kind' : 'Set the kind'} {...small} disabled={busy} accessibilityLabel={`${kind ? 'Change' : 'Set'} the kind of ${name}`} onPress={() => onOpen('KIND')} /> : null}
          <Button label="Rename" {...small} disabled={busy} accessibilityLabel={`Rename ${name}`} onPress={() => onOpen('RENAME')} />
          <Button label={isActive ? 'Archive' : 'Restore'} {...small} loading={sending} disabled={busy} accessibilityLabel={`${isActive ? 'Archive' : 'Restore'} ${name}`} onPress={onSwitch} />
        </>
      ) : null}
    </HrFoldedRow>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
});
