import { HrReasonField } from '@/components/hr/HrFields';
import { HrFormSheet } from '@/components/hr/HrForm';
import { HrSheetText } from '@/components/hr/HrSheet';
import { showToast } from '@/components/Toast';
import type { HrSender } from '@/hooks/use-hr-answers';
import { useHrForm } from '@/hooks/use-hr-form';
import type { HrRequest } from '@/lib/hr/answer-request';
import { WRITE_WHY } from '@/lib/hr/leave-changes';
import { REASON_HELP } from '@/lib/hr/leave-text';
import { STILL_SENDING } from '@/lib/hr/save-problem';

type Props<T> = {
  /** As it was when the window opened: what somebody else changes meanwhile has to be looked at first. */
  record: T;
  /** The one of now, for "Reload". */
  read: () => Promise<T>;
  about: (record: T) => string;
  words: { title: string; follows: string; save: string; done: string };
  request: (record: T, reason: string) => HrRequest;
  sendAs: string;
  sender: HrSender;
  onClose: () => void;
};

/** Cancels an approved leave or permission, with a reason. */
export function HrCancelSheet<T>({ record: openedWith, read, about, words, request, sendAs, sender, onClose }: Props<T>) {
  const form = useHrForm({ start: { record: openedWith, reason: '' }, isTakenOnce: true, read: async () => ({ record: await read(), reason: '' }), fields: ['reason'] });
  const { record, reason } = form.values;

  async function save() {
    const done = await form.submit(reason.trim() ? {} : { reason: WRITE_WHY }, async () => {
      const sent = await sender.send<unknown>([sendAs], request(record, reason.trim()));
      if (!sent) return STILL_SENDING;
    });
    if (!done) return;
    showToast(words.done);
    onClose();
  }

  return (
    <HrFormSheet title={words.title} subtitle={about(record)} form={form} label={words.save} danger onSave={() => void save()} onClose={onClose}>
      <HrSheetText>{words.follows}</HrSheetText>
      <HrReasonField hint={REASON_HELP} {...form.field('reason')} />
    </HrFormSheet>
  );
}
