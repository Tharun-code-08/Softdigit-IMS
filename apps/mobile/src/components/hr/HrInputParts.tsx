import { DetailField } from '@/components/DetailField';
import { HrAmountLine } from '@/components/hr/HrAmounts';
import { HrItem, HrSection, HrText } from '@/components/hr/HrParts';
import { HrRunNotices } from '@/components/hr/HrRunParts';
import { Button } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { stampText } from '@/lib/hr/clock';
import { formatMonth } from '@/lib/hr/dates';
import { closedFacts, moneyName, moneyText, monthClosePath, openDaysText, untimedText } from '@/lib/hr/input-text';
import type { ClosedDays, PayInput } from '@/lib/hr/input-types';
import { openHrAddress } from '@/lib/hr/open-page';
import { rupees } from '@/lib/hr/payroll-format';

/** Pieces for what is typed for a month. */

/** What is typed for somebody, each with why and by whom. `onTakeOut`: left out, nothing can be taken out now. `name`: of the person, for a screen reader. */
export function HrTypedInputs({ inputs, name, isBlocked, onTakeOut }: { inputs: readonly PayInput[]; name: string; isBlocked: boolean; onTakeOut?: (input: PayInput) => void }) {
  return inputs.map((input, at) => {
    const { id, number, amount, reason, by, at: when } = input;
    const title = moneyName(input);
    const kind = number === null ? moneyText(input) : undefined;
    return (
      <HrItem key={id} first={at === 0}>
        <HrAmountLine label={title} amount={amount === null ? '' : rupees(amount)} note={[kind === title ? undefined : kind, reason, `${by}, ${stampText(when)}`].filter(Boolean).join('\n')} />
        {onTakeOut ? <Button label="Take out" variant="ghost" size="sm" fullWidth={false} disabled={isBlocked} accessibilityLabel={`Take out ${title} of ${name}`} onPress={() => onTakeOut(input)} /> : null}
      </HrItem>
    );
  });
}

/** For whoever may change days: the page on which a month is closed and opened again. */
export function HrMonthCloseButton({ month }: { month: string }) {
  const { holds } = useHrRights();
  return holds('employee:write') ? <Button label={`Open the month close of ${formatMonth(month)}`} variant="secondary" size="sm" fullWidth={false} onPress={() => openHrAddress(monthClosePath(month))} /> : null;
}

/** The days of somebody as they were closed. They are changed there, and not here. */
export function HrClosedDays({ month, closed }: { month: string; closed: ClosedDays }) {
  const { openDays, untimedDays, isAbsent } = closed;
  return (
    <HrSection title="Days from attendance">
      {openDays > 0 ? <HrRunNotices notices={[{ tone: 'warning', title: openDaysText(openDays), message: 'Pay can be calculated once every day of this person is closed.' }]} /> : closedFacts(closed).map(({ label, value }) => <DetailField key={label} label={label} value={value} />)}
      {untimedDays > 0 && openDays === 0 ? <HrRunNotices notices={[{ tone: 'info', title: untimedText(untimedDays), message: 'Nobody recorded a time on them, so their hours are typed.' }]} /> : null}
      {isAbsent ? <HrRunNotices notices={[{ tone: 'warning', title: 'Absent on every working day', message: 'Only time that was worked is paid, and no days off or holidays.' }]} /> : null}
      <HrMonthCloseButton month={month} />
    </HrSection>
  );
}

/** Said over a month whose days come from attendance. */
export const HrFromAttendance = () => <HrText tone="muted">The days and hours come from the closed month. Only earnings and deductions are typed here, and the hours of days before attendance began.</HrText>;
