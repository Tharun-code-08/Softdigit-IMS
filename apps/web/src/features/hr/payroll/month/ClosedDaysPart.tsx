import { useSetMaternity, type InputPerson } from '@/hooks/use-pay-inputs';
import { showActionSuccess } from '@/lib/action-feedback';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { lengthText } from '../../attendance/day-text';
import { formatMonth } from '../../data/dates';
import { saveProblem } from '../../roster/save-problem';
import { Banner, Button, DetailList, DetailRow, TextLink } from '../../ui/basics';
import { monthClosePath } from './input-text';

/** For whoever may change days: the page on which a month is closed and opened again. */
export function MonthCloseLink({ month }: { month: string }) {
  const canOpen = useAuthStore((s) => hasPermission(s.user, 'employee:write'));
  return canOpen ? <TextLink to={monthClosePath(month)}>Open the month close of {formatMonth(month)}</TextLink> : null;
}

/** The days of somebody as they were closed. They are changed there, and not here. */
export function ClosedDaysPart({ month, person: { closed } }: { month: string; person: InputPerson }) {
  if (!closed) return null;
  const { openDays, untimedDays, unpaidDays, missedMinutes, normalMinutes, permissionMinutes, extraMinutes, holidaysWorked, isAbsent } = closed;
  return (
    <section className="flex flex-col gap-3">
      <h3 className="hr-headline">Days from attendance</h3>
      {openDays > 0
        ? <Banner tone="warning" title={`${openDays} ${openDays === 1 ? 'day is' : 'days are'} not closed yet`} message="Pay can be calculated once every day of this person is closed." />
        : (
          <DetailList>
            <DetailRow label="Unpaid days">{unpaidDays}</DetailRow>
            <DetailRow label="Time not paid">{lengthText(missedMinutes)}</DetailRow>
            <DetailRow label="Worked">{lengthText(normalMinutes)}</DetailRow>
            <DetailRow label="Paid permission">{lengthText(permissionMinutes)}</DetailRow>
            <DetailRow label="Extra time">{lengthText(extraMinutes)}</DetailRow>
            <DetailRow label="Holidays with double pay">{holidaysWorked}</DetailRow>
          </DetailList>
        )}
      {untimedDays > 0 && !openDays && <Banner tone="info" title={`${untimedDays} working ${untimedDays === 1 ? 'day was' : 'days were'} before attendance began`} message="Nobody recorded a time on them, so their hours are typed." />}
      {isAbsent && <Banner tone="warning" title="Absent on every working day" message="Only time that was worked is paid, and no days off or holidays." />}
      <p className="hr-sub"><MonthCloseLink month={month} /></p>
    </section>
  );
}

const PAYERS = [['COMPANY', 'The company pays'], ['ESI', 'ESI pays']] as const;

/** The days of a maternity leave are paid here, or by ESI. Only HR knows it. */
export function MaternityPart({ person: { employee, mayType, maternity } }: { person: InputPerson }) {
  const save = useSetMaternity(employee.id);
  if (!maternity) return null;
  const { paidBy, version } = maternity;
  const said = PAYERS.find(([value]) => value === paidBy)?.[1];
  return (
    <section className="flex flex-col gap-3">
      <h3 className="hr-headline">Maternity leave</h3>
      <p className="hr-sub">{said ? `${said}.` : 'Nobody has said yet who pays these days.'} When ESI pays, the days are not paid here, and nobody counts as absent. The answer holds for 12 months.</p>
      {mayType && (
        <div className="flex flex-wrap gap-3">
          {PAYERS.filter(([value]) => value !== paidBy).map(([value, label]) => (
            <Button key={value} look="secondary" size="small" disabled={save.isPending} onClick={() => save.mutate({ version, paidBy: value }, { onSuccess: () => showActionSuccess({ message: `Saved for ${employee.name}` }) })}>{label}</Button>
          ))}
        </div>
      )}
      {save.isError && <Banner tone="danger" title={saveProblem(save.error, []).window} />}
    </section>
  );
}
