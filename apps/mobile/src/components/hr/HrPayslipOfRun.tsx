import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useIsFetching } from '@tanstack/react-query';
import { DetailField } from '@/components/DetailField';
import { HrAmountLine } from '@/components/hr/HrAmounts';
import { HrChoiceField, HrMoneyField, HrTextField } from '@/components/hr/HrFields';
import { HrFormSheet } from '@/components/hr/HrForm';
import { HrRow } from '@/components/hr/HrLinks';
import { HrButtons, HrLocked, HrSection, HrStatuses, HrText } from '@/components/hr/HrParts';
import { HrPayScroll } from '@/components/hr/HrPayScroll';
import { HrCompanyPart } from '@/components/hr/HrRunLists';
import { HrStepNotice } from '@/components/hr/HrRunParts';
import { HrSheet, HrSheetText } from '@/components/hr/HrSheet';
import { HrSlipFile } from '@/components/hr/HrSlipRelease';
import { showToast } from '@/components/Toast';
import { Button } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrSender, type HrSender } from '@/hooks/use-hr-answers';
import { useHrForm } from '@/hooks/use-hr-form';
import { useHrWindow } from '@/hooks/use-hr-window';
import { usePayRights } from '@/hooks/use-hr-payroll';
import { getApiErrorMessage } from '@/lib/api-error';
import { isMonthClose, WHO_CLOSES } from '@/lib/hr/check-text';
import { addMonths, formatMonth } from '@/lib/hr/dates';
import { hrKeys, PAYROLL_CHANGES } from '@/lib/hr/hr-keys';
import { hrRouteFor } from '@/lib/hr/hr-links';
import { payslipPath } from '@/lib/hr/hr-pages';
import { countedText, daysText, noteOfLine } from '@/lib/hr/line-text';
import { openHrAddress } from '@/lib/hr/open-page';
import type { PartType } from '@/lib/hr/pay-types';
import { rupees, runMarks, runStatus, titleOfRun } from '@/lib/hr/payroll-format';
import { addLineRequest, LINE_LOST, lineProblems, removeLineRequest, type TypedLine } from '@/lib/hr/run-requests';
import type { FullPayslip, FullRun, OldPayslip, OldPayslipLine, OldRun, PayrollRun } from '@/lib/hr/run-types';
import { isDone, may } from '@/lib/hr/run-view';
import { mayBeSaved, STILL_SENDING } from '@/lib/hr/save-problem';
import { colors, spacing, typography } from '@/theme';

/** One payslip of a run, line by line. The website's PayslipDialog of both payrolls. */

const SIDES: readonly (readonly [PartType, string])[] = [['EARNING', 'Earnings'], ['DEDUCTION', 'Deductions']];

/** Whose payslip it is, and in which run. */
function Head({ run, slip: { employee, net }, month }: { run: PayrollRun; slip: Pick<OldPayslip, 'employee' | 'net'>; month: string }) {
  return (
    <View style={styles.head}>
      <Text style={styles.name} accessibilityRole="header">{employee.name}</Text>
      <HrText tone="muted">{`${employee.employeeCode}, ${formatMonth(month)}`}</HrText>
      <Text style={styles.net}>{`Net pay ${rupees(net)}`}</Text>
      <HrText tone="muted">{titleOfRun(run)}</HrText>
      <HrStatuses statuses={[runStatus(run), ...runMarks(run)]} />
    </View>
  );
}

/** Of the new payroll: below each line what it comes from. No line can be changed here. Once the run is approved it can be given out. */
export function HrFullPayslip({ run, slip, isFresh, isOff }: { run: FullRun; slip: FullPayslip; isFresh: boolean; isOff: boolean }) {
  const { lines, net, gross, deductions, employer, wages, causes = [], facts, holdsMonth, notes = [] } = slip;
  const month = slip.month ?? run.month;
  const sums: Record<PartType, string> = { EARNING: gross, DEDUCTION: deductions };
  const { answersApprovals } = useHrRights();
  const others = run.payslips.filter((one) => one.employeeId === slip.employeeId && one.id !== slip.id);
  return (
    <HrPayScroll>
      <Head run={run} slip={slip} month={month} />
      {holdsMonth === false ? <HrSheetText tone="info">{`This is not the normal pay of ${formatMonth(month)}.`}</HrSheetText> : null}
      {/* A link can name only the person, and the payment is for all of them together. */}
      {others.length > 0 ? (
        <HrSection title={`Also in this run for ${slip.employee.name}`}>
          {others.map((one) => <HrRow key={one.id} title={`Payslip of ${formatMonth(one.month ?? run.month)}`} text={`Net pay ${rupees(one.net)}`} to={payslipPath(run, one.id)} />)}
        </HrSection>
      ) : null}
      {isDone(run) ? <HrSlipFile run={run} slip={slip} isFresh={isFresh} isOff={isOff} /> : null}
      {/* They are of now, so they say nothing about payslips that are out of date. */}
      {run.outOfDate || isOff ? null : notes.map(({ code, text, link }) => (
        <View key={code + text} style={styles.note}>
          <HrSheetText tone={code === 'NEGATIVE_NET' ? 'problem' : 'warning'}>{text}</HrSheetText>
          {!answersApprovals && isMonthClose(link)
            ? <HrText tone="muted">{WHO_CLOSES}</HrText>
            : <Button label={hrRouteFor(link) ? 'Open' : 'Open on the website'} variant="ghost" size="sm" fullWidth={false} accessibilityLabel={`Open what this is about: ${text}`} onPress={() => openHrAddress(link)} />}
        </View>
      ))}
      {facts ? (
        <HrSection>
          {facts.designation ? <DetailField label="Designation" value={facts.designation} /> : null}
          {facts.department ? <DetailField label="Department" value={facts.department} /> : null}
          {facts.shop ? <DetailField label="Shop" value={facts.shop} /> : null}
          <DetailField label="Days" value={daysText(facts.days)} />
        </HrSection>
      ) : null}
      {SIDES.map(([type, title]) => {
        const ofType = lines.filter((line) => line.type === type);
        return ofType.length === 0 ? null : (
          <HrSection key={type} title={title}>
            {ofType.map((line) => <HrAmountLine key={line.id} label={line.name} amount={rupees(line.amount)} note={noteOfLine(line)} />)}
            <HrAmountLine label="Together" amount={rupees(sums[type])} isTotal />
            {type === 'EARNING' && wages ? <HrText tone="muted">{`What counts for PF and ESI: ${countedText(wages)}`}</HrText> : null}
          </HrSection>
        );
      })}
      <HrSection><HrAmountLine label="Net pay" amount={rupees(net)} isTotal /></HrSection>
      {causes.length > 0 ? (
        <HrSection title={`Compared with ${formatMonth(addMonths(run.month, -1))}`}>
          {causes.map((cause) => <HrText key={cause}>{`• ${cause}`}</HrText>)}
        </HrSection>
      ) : null}
      {employer ? <HrCompanyPart paid={employer} title="Paid by the company" about="On top of the pay. None of it is taken from it." /> : null}
    </HrPayScroll>
  );
}

/** Of the payroll of before. In a draft lines can be typed into it, and taken out again. */
export function HrOldPayslip({ run, slip, isFresh }: { run: OldRun; slip: OldPayslip; isFresh: boolean }) {
  const { employee, lines, net } = slip;
  const { changes, isOwn: isOwnRecord } = usePayRights();
  const sender = useHrSender(PAYROLL_CHANGES);
  const [asking, setAsking] = useState<{ step: 'add' } | { step: 'remove'; line: OldPayslipLine } | null>(null);
  const [notice, setNotice] = useState('');
  const isDraft = may(run, 'generate', changes);
  const isOwn = isOwnRecord(employee.id);
  const mayType = isDraft && !isOwn;
  // Once the run is no draft any more, or the line is gone, its window is over. That of a new line stays: it may be saying why it was refused.
  if (asking?.step === 'remove' && (!mayType || !lines.some(({ id }) => id === asking.line.id))) setAsking(null);

  function ask(next: typeof asking) {
    setNotice('');
    setAsking(next);
  }
  const shared = { slip, sender, onNotice: setNotice, onClose: () => setAsking(null) };
  // Neither a key nor a version goes with a new line, so none is added by an old payslip: one whose answer was lost can be there already.
  const isReading = useIsFetching({ queryKey: hrKeys.payRunDetails(run.id) }) > 0;
  const isBlocked = !isFresh || isReading || sender.busy;
  return (
    <>
      <HrStepNotice text={notice} onClose={() => setNotice('')} />
      <HrPayScroll>
        <Head run={run} slip={slip} month={run.month} />
        {SIDES.map(([type, title]) => {
          const ofType = lines.filter((line) => line.type === type);
          return ofType.length === 0 ? null : (
            <HrSection key={type} title={title}>
              {ofType.map((line) => (
                <View key={line.id}>
                  <HrAmountLine label={line.name} amount={rupees(line.amount)} note={line.isManual ? 'Typed' : undefined} />
                  {line.isManual && mayType ? <Button label="Remove" variant="ghost" size="sm" fullWidth={false} disabled={isBlocked} accessibilityLabel={`Remove ${line.name} from ${employee.name}`} onPress={() => ask({ step: 'remove', line })} /> : null}
                </View>
              ))}
            </HrSection>
          );
        })}
        <HrSection><HrAmountLine label="Net pay" amount={rupees(net)} isTotal /></HrSection>
        {mayType ? <HrButtons><Button label="Add line" icon="add" variant="secondary" size="sm" fullWidth={false} disabled={isBlocked} accessibilityLabel={`Add a line for ${employee.name}`} onPress={() => ask({ step: 'add' })} /></HrButtons> : null}
        {isDraft && isOwn ? <HrLocked>This is your own payslip. Only the Owner can add a line or take one out.</HrLocked> : null}
      </HrPayScroll>
      {asking?.step === 'add' ? <AddLineSheet {...shared} month={run.month} /> : null}
      {asking?.step === 'remove' ? <RemoveLineSheet {...shared} line={asking.line} /> : null}
    </>
  );
}

type SheetProps = { slip: OldPayslip; sender: HrSender; onNotice: (text: string) => void; onClose: () => void };
const KINDS: { value: PartType; title: string }[] = [{ value: 'DEDUCTION', title: 'Deduction' }, { value: 'EARNING', title: 'Earning' }];

/** An earning or a deduction that is typed for one payslip. It stays when the payslips are built again. */
function AddLineSheet({ slip: { id, employee }, month, sender, onNotice, onClose }: SheetProps & { month: string }) {
  const form = useHrForm<TypedLine>({ start: { type: 'DEDUCTION', name: '', amount: '' }, isTakenOnce: false });
  const { type } = form.values;
  const save = () =>
    form.submit(lineProblems(form.values), async () => {
      try {
        const sent = await sender.send<unknown>([id], addLineRequest(id, form.values));
        if (!sent) return STILL_SENDING;
        showToast('Line added');
      } catch (error) {
        if (!mayBeSaved(error)) throw error;
        // Neither a key nor a version goes with it, so a second press could add it twice.
        onNotice(LINE_LOST);
      }
      onClose();
    });
  return (
    <HrFormSheet title={`Add a line for ${employee.name}`} subtitle={formatMonth(month)} form={form} label="Add line" onSave={() => void save()} onClose={onClose}>
      <HrChoiceField label="Kind of line" choices={KINDS} {...form.field('type')} />
      <HrTextField label="Line name" placeholder={type === 'EARNING' ? 'Bonus' : 'Advance recovery'} maxLength={100} {...form.field('name')} />
      <HrMoneyField label="Amount" {...form.field('amount')} />
    </HrFormSheet>
  );
}

function RemoveLineSheet({ slip: { id, employee }, line, sender, onNotice, onClose }: SheetProps & { line: OldPayslipLine }) {
  const { sending, problem, submit } = useHrWindow();
  const remove = () =>
    submit({}, async () => {
      try {
        const sent = await sender.send<unknown>([id], removeLineRequest(line.id));
        if (!sent) return STILL_SENDING;
        showToast('Line removed');
      } catch (error) {
        onNotice(mayBeSaved(error) ? 'No answer came. Look at the lines below whether it is still there.' : getApiErrorMessage(error, 'Could not remove the line.'));
      }
      onClose();
    });
  return (
    <HrSheet
      title={`Remove ${line.name}?`}
      subtitle={`${employee.name}, ${rupees(line.amount)}`}
      busy={sending}
      onClose={onClose}
      footer={
        <>
          <Button label="Go back" variant="secondary" size="sm" disabled={sending} onPress={onClose} />
          <Button label="Remove line" variant="danger" size="sm" loading={sending} onPress={() => void remove()} />
        </>
      }
    >
      <HrSheetText>The totals of the payslip and the run change with it.</HrSheetText>
      {problem.window ? <HrSheetText tone="problem">{problem.window}</HrSheetText> : null}
    </HrSheet>
  );
}

const styles = StyleSheet.create({
  head: { gap: spacing.xs },
  name: { fontSize: typography.size.xl, fontWeight: '700', color: colors.text },
  net: { fontSize: typography.size.lg, fontWeight: '700', color: colors.text },
  note: { gap: spacing.xs },
});
