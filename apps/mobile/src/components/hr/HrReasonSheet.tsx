import type { ReactNode } from 'react';
import { HrReasonField } from '@/components/hr/HrFields';
import { HrFormSheet } from '@/components/hr/HrForm';
import { HrSheetText } from '@/components/hr/HrSheet';
import { showToast } from '@/components/Toast';
import type { HrSender } from '@/hooks/use-hr-answers';
import { useHrForm } from '@/hooks/use-hr-form';
import type { HrRequest } from '@/lib/hr/answer-request';
import { STILL_SENDING } from '@/lib/hr/save-problem';

type Props = {
  title: string;
  about?: string;
  /** What happens then, a sentence or two each. */
  follows: readonly string[];
  label: string;
  danger?: boolean;
  done: string;
  hasReason?: boolean;
  /** What is sent. Asked for at each press. */
  request: (reason: string) => HrRequest;
  /** The server takes it only once: with a key, a version, or because it is done by then. */
  isTakenOnce?: boolean;
  sendAs: string;
  sender: HrSender;
  onClose: () => void;
  children?: ReactNode;
};

/**
 * A window that says what follows and, unless it is left out, asks why. Like HrActionSheet, and with the words of a form after a
 * lost answer: the button can be pressed again.
 */
export function HrReasonSheet({ title, about, follows, label, danger = false, done, hasReason = true, request, isTakenOnce = true, sendAs, sender, onClose, children }: Props) {
  const form = useHrForm({ start: { reason: '' }, isTakenOnce });
  async function save() {
    const reason = form.values.reason.trim();
    const isSaved = await form.submit(hasReason && !reason ? { reason: 'Write why.' } : {}, async () => {
      const sent = await sender.send<unknown>([sendAs], request(reason));
      if (!sent) return STILL_SENDING;
    });
    if (!isSaved) return;
    showToast(done);
    onClose();
  }
  return (
    <HrFormSheet title={title} subtitle={about} form={form} label={label} danger={danger} onSave={() => void save()} onClose={onClose}>
      {follows.map((text) => <HrSheetText key={text}>{text}</HrSheetText>)}
      {children}
      {hasReason ? <HrReasonField hint="Required. It stands in the change history." {...form.field('reason')} /> : null}
    </HrFormSheet>
  );
}
