import { useState, type ReactNode } from 'react';
import { useLeaveAvailable, useLeaveTypes } from '@/hooks/use-leave';
import { useCancelLeave, useChangeLeave, useTakeDayBack, useTakeOutDays, type LeaveCount, type LeaveDetail } from '@/hooks/use-leave-requests';
import { showActionSuccess } from '@/lib/action-feedback';
import { formatDay } from '../data/dates';
import { useOpenedRecord } from '../job/opened-record';
import { companyToday } from '../payroll/payroll-format';
import { NO_PROBLEM, saveProblem } from '../roster/save-problem';
import { Banner, Button } from '../ui/basics';
import { CancelButton, Modal } from '../ui/dialogs';
import { Checkbox, TextArea } from '../ui/fields';
import { InView } from './InView';
import { countText, daysText, openDays, periodText, REASON_HELP, withPart } from './leave-text';
import { mayBeHalf, PeriodFields, type Period } from './PeriodFields';

const WRITE_WHY = { reason: 'Write why.' };
const ReasonField = (field: { value: string; onChange: (reason: string) => void; error?: string }) => <TextArea label="Reason" helper={REASON_HELP} maxLength={500} {...field} />;

/** `read`: gives the leave of now, when somebody else has changed it since the window opened. */
type ChangeProps = { leave: LeaveDetail; read: () => Promise<{ data?: LeaveDetail; error?: unknown }>; onClose: () => void };
const aboutText = ({ name, type, from, to, part }: LeaveDetail) => `${name}. ${type.name}, ${periodText({ from, to, part })}`;

/** Other dates. As with new leave, the server first says what they take. */
export function NewDatesDialog({ leave: openedWith, read, onClose }: ChangeProps) {
  const change = useChangeLeave();
  const types = useLeaveTypes();
  const { yearStart = 1 } = useLeaveAvailable(true).data ?? {};
  const [typed, setTyped] = useState<Partial<Period>>({});
  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState<{ of: string; count: LeaveCount } | null>(null);
  const { record, errors, show, clear, refused, banner } = useOpenedRecord(openedWith, ['from', 'to', 'part', 'reason'], read);
  const period: Period = { from: record.from, to: record.to, part: record.part, ...typed };
  const hasHalves = mayBeHalf(period, types.data?.find(({ id }) => id === record.type.id));
  // While the types are not there, a half stays the half that it is.
  const isHalf = hasHalves || (!types.data && period.from === period.to);
  const asked = { id: record.id, version: record.version, ...period, part: isHalf ? period.part : 'WHOLE' as const };
  const count = preview?.of === JSON.stringify(asked) ? preview.count : null;

  async function submit() {
    const fields: Record<string, string> = count && !reason.trim() ? WRITE_WHY : {};
    show({ fields, window: '' });
    if (Object.keys(fields).length > 0) return;
    try {
      if (!count) return setPreview({ of: JSON.stringify(asked), count: await change.mutateAsync({ ...asked, preview: true }) });
      await change.mutateAsync({ ...asked, reason: reason.trim(), preview: false });
      showActionSuccess({ message: 'Leave changed' });
      onClose();
    } catch (err: unknown) {
      refused(err);
    }
  }
  const busy = change.isPending;
  return (
    <Modal
      title="New dates"
      subtitle={aboutText(record)}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={busy} onClick={onClose} /><Button type="submit" busy={busy && (count ? 'Saving' : 'Working it out')}>{count ? 'Save the new dates' : 'See what it takes'}</Button></>}
    >
      <PeriodFields keepsLast period={period} hasHalves={hasHalves} errors={errors} onChange={(patch) => { setTyped((now) => ({ ...now, ...patch })); clear(); }} />
      <ReasonField value={reason} onChange={(next) => { setReason(next); clear(); }} error={errors.reason} />
      {count && <InView><Banner tone="info" title="What it takes" message={countText(count, { type: record.type.name, from: period.from, yearStart })} /></InView>}
      {banner}
    </Modal>
  );
}

/** The days that count, each with the half or halves of it. */
function daysOf({ halves }: LeaveDetail) {
  const days = new Map<string, LeaveDetail['halves']>();
  for (const half of halves) days.set(half.date, [...(days.get(half.date) ?? []), half]);
  return [...days].map(([date, of]) => ({ date, text: withPart(formatDay(date), of.length > 1 ? 'WHOLE' : of[0].half) }));
}

/** Single days that are not leave after all. `isOwn`: of somebody who may plan their own leave only from tomorrow on. */
export function TakeOutDialog({ leave: openedWith, isOwn, read, onClose }: ChangeProps & { isOwn: boolean }) {
  const takeOut = useTakeOutDays();
  const [chosen, setChosen] = useState<string[]>([]);
  const [reason, setReason] = useState('');
  const { record, errors, show, clear, refused, banner } = useOpenedRecord(openedWith, ['dates', 'reason'], read);
  const all = daysOf(record);
  const open = openDays(record, isOwn ? companyToday() : null);
  const days = all.filter(({ date }) => open.includes(date));
  const dates = days.map(({ date }) => date).filter((date) => chosen.includes(date));

  async function submit() {
    const fields = { ...(dates.length === 0 && { dates: 'Choose at least one day.' }), ...(!reason.trim() && WRITE_WHY) };
    show({ fields, window: '' });
    if (Object.keys(fields).length > 0) return;
    try {
      await takeOut.mutateAsync({ id: record.id, version: record.version, dates, reason: reason.trim() });
      showActionSuccess({ message: `${daysText(dates.length)} taken out` });
      onClose();
    } catch (err: unknown) {
      refused(err);
    }
  }
  return (
    <Modal
      title="Take days out"
      subtitle={aboutText(record)}
      busy={takeOut.isPending}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={takeOut.isPending} onClick={onClose} /><Button type="submit" busy={takeOut.isPending && 'Saving'}>Take them out</Button></>}
    >
      <p className="hr-body">Choose the days that are not leave. Paid ones go back to the balance.</p>
      <div role="group" aria-label="Days of this leave" className="flex max-h-60 shrink-0 flex-col gap-3 overflow-y-auto">
        {days.map(({ date, text }) => (
          <Checkbox key={date} showLabel label={text} checked={chosen.includes(date)} onChange={(on) => { setChosen((now) => (on ? [...now, date] : now.filter((one) => one !== date))); clear(); }} />
        ))}
      </div>
      {errors.dates && <p role="alert" className="hr-foot text-hr-danger">{errors.dates}</p>}
      {all.length > 0 && dates.length === all.length && <Banner tone="warning" title="These are all days, so the leave is cancelled" />}
      <ReasonField value={reason} onChange={(next) => { setReason(next); clear(); }} error={errors.reason} />
      {banner}
    </Modal>
  );
}

export function CancelLeaveDialog({ leave: openedWith, read, onClose }: ChangeProps) {
  const cancel = useCancelLeave();
  const [reason, setReason] = useState('');
  const { record, errors, show, clear, refused, banner } = useOpenedRecord(openedWith, ['reason'], read);
  async function submit() {
    show({ fields: reason.trim() ? {} : WRITE_WHY, window: '' });
    if (!reason.trim()) return;
    try {
      await cancel.mutateAsync({ id: record.id, version: record.version, reason: reason.trim() });
      showActionSuccess({ message: 'Leave cancelled' });
      onClose();
    } catch (err: unknown) {
      refused(err);
    }
  }
  return (
    <NoLeaveWindow title="Cancel this leave?" about={aboutText(record)} button="Cancel the leave" busy={cancel.isPending && 'Cancelling'} onSubmit={() => void submit()} onClose={onClose}>
      <p className="hr-body">None of its days is leave any more, and paid days go back to the balance. The leave stays in the list as cancelled.</p>
      <ReasonField value={reason} onChange={(next) => { setReason(next); clear(); }} error={errors.reason} />
      {banner}
    </NoLeaveWindow>
  );
}

/** One day, or half of it, from a page that shows the day. */
export function TakeDayBackDialog({ requestId, date, about, onClose }: { requestId: string; date: string; about: string; onClose: () => void }) {
  const takeBack = useTakeDayBack();
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState(NO_PROBLEM);
  async function submit() {
    setProblem({ fields: reason.trim() ? {} : WRITE_WHY, window: '' });
    if (!reason.trim()) return;
    try {
      await takeBack.mutateAsync({ id: requestId, date, reason: reason.trim() });
      showActionSuccess({ message: 'Leave taken back' });
      onClose();
    } catch (err: unknown) {
      setProblem(saveProblem(err, ['reason']));
    }
  }
  return (
    <NoLeaveWindow title="Take the leave back?" about={about} button="Take it back" busy={takeBack.isPending && 'Taking back'} onSubmit={() => void submit()} onClose={onClose}>
      <p className="hr-body">It is not leave any more, and the day counts by the check-ins. If it was paid, it goes back to the balance. Other days of the same leave stay.</p>
      <ReasonField value={reason} onChange={setReason} error={problem.fields.reason} />
      {problem.window && <Banner tone="danger" title={problem.window} />}
    </NoLeaveWindow>
  );
}

function NoLeaveWindow({ title, about, button, busy, onSubmit, onClose, children }: { title: string; about: string; button: string; busy: string | false; onSubmit: () => void; onClose: () => void; children: ReactNode }) {
  return (
    <Modal
      title={title}
      subtitle={about}
      busy={Boolean(busy)}
      onClose={onClose}
      onSubmit={onSubmit}
      footer={<><CancelButton busy={Boolean(busy)} onClick={onClose}>Go back</CancelButton><Button type="submit" look="danger" busy={busy}>{button}</Button></>}
    >
      {children}
    </Modal>
  );
}
