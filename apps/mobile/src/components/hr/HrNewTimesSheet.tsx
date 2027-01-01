import { useState } from 'react';
import { HrDateField, HrReasonField, HrTimeField } from '@/components/hr/HrFields';
import { HrFormSheet } from '@/components/hr/HrForm';
import { HrSheetText } from '@/components/hr/HrSheet';
import { showToast } from '@/components/Toast';
import type { HrSender } from '@/hooks/use-hr-answers';
import { useHrForm } from '@/hooks/use-hr-form';
import { companyToday } from '@/lib/hr/clock';
import { aboutPermission, CHANGE_WORDS, oneYearAfter, SEE_FIRST, WRITE_WHY } from '@/lib/hr/leave-changes';
import { changePermissionRequest } from '@/lib/hr/leave-requests';
import { REASON_HELP } from '@/lib/hr/leave-text';
import { countText, wrongTimes } from '@/lib/hr/permission-text';
import type { PermissionCount, PermissionDetail, PermissionTimes } from '@/lib/hr/permission-types';
import { STILL_SENDING } from '@/lib/hr/save-problem';

/** The day and the times of a permission, by the clocks of the company. */
export function HrPermissionTimesFields({ times: { date, from, to }, errors, onChange }: { times: PermissionTimes; errors: Record<string, string>; onChange: (patch: Partial<PermissionTimes>) => void }) {
  return (
    <>
      <HrDateField label="Day" value={date} max={oneYearAfter(companyToday())} onChange={(next) => onChange({ date: next })} error={errors.date} />
      <HrTimeField label="From" value={from} start="16:00" onChange={(next) => onChange({ from: next })} error={errors.from} />
      <HrTimeField label="To" value={to} start={from || '18:00'} onChange={(next) => onChange({ to: next })} error={errors.to} />
    </>
  );
}

const timesOf = (permission: PermissionDetail) => ({ permission, date: permission.date, from: permission.from, to: permission.to, reason: '' });

type Props = {
  permission: PermissionDetail;
  /** The permission of now, for "Reload". */
  read: () => Promise<PermissionDetail>;
  sendAs: string;
  sender: HrSender;
  onClose: () => void;
};

/** Another day or other times of an approved permission. The server first says what they take. */
export function HrNewTimesSheet({ permission: openedWith, read, sendAs, sender, onClose }: Props) {
  const [preview, setPreview] = useState<{ of: string; count: PermissionCount } | null>(null);
  const form = useHrForm({ start: timesOf(openedWith), isTakenOnce: true, read: async () => timesOf(await read()), fields: ['date', 'from', 'to', 'reason'] });
  const { permission, date, from, to, reason } = form.values;
  const times: PermissionTimes = { date, from, to };
  const asked = JSON.stringify([permission.version, times]);
  const takes = preview?.of === asked ? countText(preview.count) : '';
  const words = CHANGE_WORDS.TIMES;

  const ask = () =>
    form.submit(wrongTimes(times), async () => {
      const sent = await sender.send<PermissionCount>([sendAs], changePermissionRequest(permission, times));
      if (!sent) return STILL_SENDING;
      setPreview({ of: asked, count: sent.data });
    }, { changes: false });
  async function save() {
    const done = await form.submit({ ...wrongTimes(times), ...(!reason.trim() && { reason: WRITE_WHY }) }, async () => {
      const sent = await sender.send<PermissionCount>([sendAs], changePermissionRequest(permission, times, reason.trim()));
      if (!sent) return STILL_SENDING;
    });
    if (!done) return;
    showToast(words.done);
    onClose();
  }

  return (
    <HrFormSheet title={words.title} subtitle={aboutPermission(permission)} form={form} label={takes ? words.save : SEE_FIRST} endIsNew={takes} onSave={() => void (takes ? save() : ask())} onClose={onClose}>
      <HrPermissionTimesFields times={times} errors={form.problem.fields} onChange={form.set} />
      <HrReasonField hint={REASON_HELP} {...form.field('reason')} />
      {takes ? <HrSheetText tone="info">{takes}</HrSheetText> : null}
    </HrFormSheet>
  );
}
