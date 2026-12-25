import { useRef, useState, type ReactNode } from 'react';
import { useLeaveAvailable, useLeaveTypes } from '@/hooks/use-leave';
import { useCancelLeave, useChangeLeave, useTakeOutLeave, type LeaveCount, type LeaveDetail } from '@/hooks/use-leave-requests';
import { showActionSuccess } from '@/lib/action-feedback';
import { formatDate, formatDay } from '../data/dates';
import { useIsOwnRecord } from '../door/use-hr-can';
import { unfinishedInputs } from '../employees/typed-inputs';
import { useOpenedRecord } from '../job/opened-record';
import { companyToday } from '../payroll/payroll-format';
import { Banner, Button } from '../ui/basics';
import { CancelButton, Modal } from '../ui/dialogs';
import { Checkbox, TextArea } from '../ui/fields';
import { countText, datesText, daysText, REASON_HELP, rulesOn, takesText } from './leave-text';
import { dateProblems, DatesFields } from './RecordLeaveDialog';

/** `read` gives the leave as it is now, for when somebody else has changed it. */
export type ChangeProps = { leave: LeaveDetail; read: () => Promise<{ data?: LeaveDetail; error?: unknown }>; onClose: () => void };

/** The days that count and can still be taken out. */
export const openDays = ({ halves, firstOpenDay }: Pick<LeaveDetail, 'halves' | 'firstOpenDay'>) => [...new Set(halves.map(({ date }) => date))].filter((date) => date >= firstOpenDay);

type WindowProps = Pick<ChangeProps, 'leave' | 'onClose'> & { title: string; form: { reason: string; setReason: (reason: string) => void }; opened: ReturnType<typeof useOpened>; busy: string | false; save: string; danger?: boolean; onSubmit: () => void; children: ReactNode };
const useOpened = (leave: LeaveDetail, read: ChangeProps['read'], ...fields: string[]) => useOpenedRecord(leave, [...fields, 'reason'], read);

/** What the three windows have in common: each needs a reason, and works on the leave it was opened with. */
function LeaveWindow({ leave, title, form: { reason, setReason }, opened, busy, save, danger, onClose, onSubmit, children }: WindowProps) {
  return (
    <Modal
      title={title}
      subtitle={`${leave.name}: ${leave.type.name}, ${datesText(leave)}`}
      busy={!!busy}
      onClose={onClose}
      onSubmit={onSubmit}
      footer={<><CancelButton busy={!!busy} onClick={onClose}>Go back</CancelButton><Button type="submit" look={danger ? 'danger' : 'primary'} busy={busy}>{save}</Button></>}
    >
      {children}
      <TextArea label="Reason" placeholder="Write a reason" helper={REASON_HELP} maxLength={500} value={reason} onChange={setReason} error={opened.errors.reason} />
      {opened.banner}
    </Modal>
  );
}
const reasonProblem = (reason: string): Record<string, string> => (reason.trim() ? {} : { reason: 'Write why.' });

/** The server says first what the new days take, as when leave is recorded. */
export function NewDatesDialog({ leave: start, read, onClose }: ChangeProps) {
  const change = useChangeLeave();
  const types = useLeaveTypes();
  const { from: leaveFrom, yearStart = 1 } = useLeaveAvailable(true).data ?? {};
  const opened = useOpened(start, read, 'from', 'to', 'part');
  const leave = opened.record;
  const [form, setForm] = useState({ from: start.from, to: start.to, part: start.part });
  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState<{ of: string; count: LeaveCount } | null>(null);
  const dates = useRef<HTMLDivElement>(null);
  const type = types.data?.find(({ id }) => id === leave.type.id);
  // What it was stays possible, also when the type has no half days any more.
  const mayBeHalf = form.from === form.to && (start.part !== 'WHOLE' || (!!type && rulesOn(type, form.from).halfDays));
  const input = { from: form.from, to: form.to, part: mayBeHalf ? form.part : 'WHOLE' as const };
  const asked = JSON.stringify([input, leave.version]);
  const count = preview?.of === asked ? preview.count : null;

  async function submit() {
    const fields = { ...dateProblems(form), ...unfinishedInputs(dates.current), ...(count && reasonProblem(reason)) };
    opened.show({ fields, window: '' });
    if (Object.keys(fields).length > 0) return;
    const { id, version } = leave;
    try {
      if (!count) return setPreview({ of: asked, count: await change.mutateAsync({ id, version, ...input, preview: true }) });
      await change.mutateAsync({ id, version, ...input, preview: false, reason: reason.trim() });
      showActionSuccess({ message: 'Leave changed' });
      onClose();
    } catch (err: unknown) {
      opened.refused(err);
    }
  }
  return (
    <LeaveWindow leave={leave} title="New dates" form={{ reason, setReason }} opened={opened} busy={change.isPending && (count ? 'Saving' : 'Working it out')} save={count ? 'Save the new dates' : 'See what it takes'} onClose={onClose} onSubmit={() => void submit()}>
      <DatesFields form={{ ...form, part: input.part }} box={dates} mayBeHalf={mayBeHalf} errors={opened.errors} onChange={(patch) => setForm((now) => ({ ...now, ...patch }))} />
      {count && (
        <Banner
          tone="info"
          title={datesText(input)}
          message={<><span className="block">{countText(count, { typeName: leave.type.name, first: [form.from, companyToday(), leaveFrom ?? ''].sort().at(-1)!, yearStart })}</span><span className="block">Until now: {datesText(leave)}, {takesText(leave)}.</span></>}
        />
      )}
    </LeaveWindow>
  );
}

/** Days on which somebody worked, or was not away after all. The rest of the leave stays. */
export function TakeOutDialog({ leave: start, read, onClose, day }: ChangeProps & { /** Only this one, from the panel of a day. */ day?: string }) {
  const takeOut = useTakeOutLeave();
  const opened = useOpened(start, read, 'dates');
  const leave = opened.record;
  const isOwn = useIsOwnRecord({ id: leave.employeeId });
  const [chosen, setChosen] = useState<readonly string[]>(day ? [day] : []);
  const [reason, setReason] = useState('');
  const possible = openDays(leave).filter((date) => !isOwn || date > companyToday());
  const dates = chosen.filter((date) => possible.includes(date)).sort();

  async function submit() {
    const fields = { ...(dates.length === 0 && { dates: day ? 'This day is no leave any more.' : 'Choose at least one day.' }), ...reasonProblem(reason) };
    opened.show({ fields, window: '' });
    if (Object.keys(fields).length > 0) return;
    try {
      await takeOut.mutateAsync({ id: leave.id, version: leave.version, dates, reason: reason.trim() });
      showActionSuccess({ message: dates.length === 1 ? 'The day is no leave any more' : `${daysText(dates.length)} taken out` });
      onClose();
    } catch (err: unknown) {
      opened.refused(err);
    }
  }
  return (
    <LeaveWindow leave={leave} title={day ? 'Take the leave back?' : 'Take days out'} form={{ reason, setReason }} opened={opened} busy={takeOut.isPending && 'Saving'} save={day ? 'Take the leave back' : dates.length ? `Take ${daysText(dates.length)} out` : 'Take days out'} onClose={onClose} onSubmit={() => void submit()}>
      <p className="hr-body">{day ? `${formatDay(day)} is no leave any more, and its days go back to the balance. The other days of this leave stay.` : 'For days on which they worked, or were not away. They go back to the balance, and the other days of this leave stay.'}</p>
      {!day && (
        <div role="group" aria-label="Days to take out" className="flex max-h-60 shrink-0 flex-col gap-3 overflow-y-auto">
          {possible.map((date) => <Checkbox key={date} showLabel label={formatDay(date)} checked={chosen.includes(date)} onChange={(on) => setChosen(on ? [...chosen, date] : chosen.filter((one) => one !== date))} />)}
        </div>
      )}
      {opened.errors.dates && <p role="alert" className="hr-foot text-hr-danger">{opened.errors.dates}</p>}
    </LeaveWindow>
  );
}

export function CancelLeaveDialog({ leave: start, read, onClose }: ChangeProps) {
  const cancel = useCancelLeave();
  const opened = useOpened(start, read);
  const leave = opened.record;
  const [reason, setReason] = useState('');

  async function submit() {
    const fields = reasonProblem(reason);
    opened.show({ fields, window: '' });
    if (fields.reason) return;
    try {
      await cancel.mutateAsync({ id: leave.id, version: leave.version, reason: reason.trim() });
      showActionSuccess({ message: 'Leave cancelled' });
      onClose();
    } catch (err: unknown) {
      opened.refused(err);
    }
  }
  return (
    <LeaveWindow leave={leave} title="Cancel this leave?" form={{ reason, setReason }} opened={opened} busy={cancel.isPending && 'Cancelling'} save="Cancel leave" danger onClose={onClose} onSubmit={() => void submit()}>
      <p className="hr-body">
        The days go back to the balance.{leave.from <= companyToday() && ` Days up to today then need attendance again, from ${formatDate(leave.from)} on.`} It cannot be undone, but the leave can be recorded again.
      </p>
    </LeaveWindow>
  );
}
