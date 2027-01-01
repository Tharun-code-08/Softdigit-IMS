import { useState, type ReactNode } from 'react';
import { HrReasonField } from '@/components/hr/HrFields';
import { HrSheet, HrSheetText } from '@/components/hr/HrSheet';
import { showToast } from '@/components/Toast';
import { Button } from '@/components/ui';
import { useHrWindow } from '@/hooks/use-hr-window';
import type { Answered } from '@/lib/hr/answer-request';

export type HrActionSheetProps = {
  title: string;
  about: string;
  /** What happens then, a sentence or two each. */
  follows: string[];
  /** The button that does it. */
  label: string;
  danger?: boolean;
  /** Left out: no reason is asked for. */
  reasonHint?: string;
  /** Sends it. Null: it is under way already. */
  save: (reason: string) => Promise<Pick<Answered, 'problem'> | null>;
  /** Said once it is done. */
  done: string;
  /** Something else about it is being sent. */
  busy?: boolean;
  onClose: () => void;
  children?: ReactNode;
};

/** A window that says what follows, asks why where that is needed, and does one thing. A refusal stays in it. */
export function HrActionSheet({ title, about, follows, label, danger = false, reasonHint, save, done, busy = false, onClose, children }: HrActionSheetProps) {
  const [reason, setReason] = useState('');
  const { problem, sending, submit } = useHrWindow(['reason']);

  const send = () =>
    submit(reasonHint && !reason.trim() ? { reason: 'Write why.' } : {}, async () => {
      const answer = await save(reason.trim());
      if (!answer) return;
      if (answer.problem !== null) return answer.problem;
      showToast(done);
      onClose();
    });

  return (
    <HrSheet
      title={title}
      subtitle={about}
      busy={sending}
      endIsNew={problem.window || problem.fields.reason}
      onClose={onClose}
      footer={
        <>
          <Button label="Go back" variant="secondary" size="sm" disabled={sending} onPress={onClose} />
          <Button label={label} variant={danger ? 'danger' : 'primary'} size="sm" loading={sending} disabled={busy} onPress={() => void send()} />
        </>
      }
    >
      {follows.map((text) => <HrSheetText key={text}>{text}</HrSheetText>)}
      {children}
      {reasonHint ? <HrReasonField hint={reasonHint} value={reason} onChange={setReason} error={problem.fields.reason} /> : null}
      {problem.window ? <HrSheetText tone="problem">{problem.window}</HrSheetText> : null}
    </HrSheet>
  );
}
