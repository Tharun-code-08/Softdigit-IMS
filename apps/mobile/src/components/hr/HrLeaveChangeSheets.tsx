import { useState } from 'react';
import { HrCheckList } from '@/components/hr/HrCheckList';
import { HrReasonField } from '@/components/hr/HrFields';
import { HrFormSheet } from '@/components/hr/HrForm';
import { HrPeriodFields } from '@/components/hr/HrLeaveFields';
import { HrSheetText } from '@/components/hr/HrSheet';
import { showToast } from '@/components/Toast';
import type { HrSender } from '@/hooks/use-hr-answers';
import { useHrForm } from '@/hooks/use-hr-form';
import { useHrLeaveOn, useHrLeaveTypes } from '@/hooks/use-hr-setup';
import { aboutLeave, CHANGE_WORDS, daysToTakeOut, SEE_FIRST, WRITE_WHY } from '@/lib/hr/leave-changes';
import { changeLeaveRequest, takeOutRequest } from '@/lib/hr/leave-requests';
import { countText, daysText, mayBeHalf, REASON_HELP } from '@/lib/hr/leave-text';
import type { LeaveCount, LeaveDetail, LeavePeriod } from '@/lib/hr/leave-types';
import { STILL_SENDING } from '@/lib/hr/save-problem';

/** The windows that change an approved leave. Each works on the leave it was opened with, until "Reload" takes in what somebody else has changed since. */
type Props = {
  leave: LeaveDetail;
  /** The leave of now. */
  read: () => Promise<LeaveDetail>;
  sendAs: string;
  sender: HrSender;
  onClose: () => void;
};

const datesOf = (leave: LeaveDetail) => ({ leave, from: leave.from, to: leave.to, part: leave.part, reason: '' });

/** Other dates. As with new leave, the server first says what they take. */
export function HrNewDatesSheet({ leave: openedWith, read, sendAs, sender, onClose }: Props) {
  const types = useHrLeaveTypes();
  const { yearStart = 1 } = useHrLeaveOn().data ?? {};
  const [preview, setPreview] = useState<{ of: string; count: LeaveCount } | null>(null);
  const form = useHrForm({ start: datesOf(openedWith), isTakenOnce: true, read: async () => datesOf(await read()), fields: ['from', 'to', 'part', 'reason'] });
  const { leave, from, to, part, reason } = form.values;
  const hasHalves = mayBeHalf({ from, to }, types.data?.find(({ id }) => id === leave.type.id));
  // While the types are not there, a half stays the half that it is.
  const isHalf = hasHalves || (!types.data && from === to);
  const period: LeavePeriod = { from, to, part: isHalf ? part : 'WHOLE' };
  const asked = JSON.stringify([leave.version, period]);
  const count = preview?.of === asked ? preview.count : null;
  const takes = count && countText(count, { type: leave.type.name, from, yearStart });
  const words = CHANGE_WORDS.DATES;

  const ask = () =>
    form.submit({}, async () => {
      const sent = await sender.send<LeaveCount>([sendAs], changeLeaveRequest(leave, period));
      if (!sent) return STILL_SENDING;
      setPreview({ of: asked, count: sent.data });
    }, { changes: false });
  async function save() {
    const done = await form.submit(reason.trim() ? {} : { reason: WRITE_WHY }, async () => {
      const sent = await sender.send<LeaveCount>([sendAs], changeLeaveRequest(leave, period, reason.trim()));
      if (!sent) return STILL_SENDING;
    });
    if (!done) return;
    showToast(words.done);
    onClose();
  }

  return (
    <HrFormSheet title={words.title} subtitle={aboutLeave(leave)} form={form} label={takes ? words.save : SEE_FIRST} endIsNew={takes ?? ''} onSave={() => void (takes ? save() : ask())} onClose={onClose}>
      <HrPeriodFields keepsLast period={{ from, to, part }} hasHalves={hasHalves} errors={form.problem.fields} onChange={form.set} />
      <HrReasonField hint={REASON_HELP} {...form.field('reason')} />
      {takes ? <HrSheetText tone="info">{takes}</HrSheetText> : null}
    </HrFormSheet>
  );
}

const nothingChosen = (leave: LeaveDetail) => ({ leave, dates: [] as string[], reason: '' });

/** Single days that are not leave after all. `ownFrom`: of the own leave only days after this one; null for everybody else. */
export function HrTakeOutSheet({ leave: openedWith, ownFrom, read, sendAs, sender, onClose }: Props & { ownFrom: string | null }) {
  const form = useHrForm({ start: nothingChosen(openedWith), isTakenOnce: true, read: async () => nothingChosen(await read()), fields: ['dates', 'reason'] });
  const { leave, reason } = form.values;
  const { days, all } = daysToTakeOut(leave, ownFrom);
  // After "Reload" a day can be gone that was chosen before.
  const dates = days.map(({ date }) => date).filter((date) => form.values.dates.includes(date));
  const words = CHANGE_WORDS.TAKE_OUT;

  async function save() {
    const done = await form.submit({ ...(dates.length === 0 && { dates: words.none }), ...(!reason.trim() && { reason: WRITE_WHY }) }, async () => {
      const sent = await sender.send<unknown>([sendAs], takeOutRequest(leave, dates, reason.trim()));
      if (!sent) return STILL_SENDING;
    });
    if (!done) return;
    showToast(`${daysText(dates.length)} taken out`);
    onClose();
  }

  return (
    <HrFormSheet title={words.title} subtitle={aboutLeave(leave)} form={form} label={words.save} onSave={() => void save()} onClose={onClose}>
      <HrSheetText>{words.follows}</HrSheetText>
      <HrCheckList label="Days of this leave" options={days.map(({ date, text }) => ({ value: date, text }))} value={dates} onChange={(next) => form.set({ dates: next })} error={form.problem.fields.dates} />
      {all > 0 && dates.length === all ? <HrSheetText tone="warning">{`${words.all}.`}</HrSheetText> : null}
      <HrReasonField hint={REASON_HELP} {...form.field('reason')} />
    </HrFormSheet>
  );
}
