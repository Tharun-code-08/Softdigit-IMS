import { useState } from 'react';
import { HrSheet, HrSheetText } from '@/components/hr/HrSheet';
import { showToast } from '@/components/Toast';
import { Button } from '@/components/ui';
import type { HrSender } from '@/hooks/use-hr-answers';
import { useHrWindow } from '@/hooks/use-hr-window';
import type { HrRequest } from '@/lib/hr/answer-request';
import { OWN_CHANGE } from '@/lib/hr/pay-change-steps';
import { noAnswerText, STILL_SENDING } from '@/lib/hr/save-problem';

type Props = {
  title: string;
  /** Whom it is about. */
  about: string;
  /** What is said yes to, and what follows. */
  follows: readonly string[];
  label: string;
  danger?: boolean;
  done: string;
  /** With the version that the page had when this opened, so the server takes it once, and only for what was shown. */
  request: HrRequest;
  /** Why nothing was done, where the server answers all the same. Null: it was. */
  notDone?: (answer: unknown) => string | null;
  sendAs: string;
  sender: HrSender;
  onClose: () => void;
};

/** One more look before a yes about the pay of one person, without anything to type. Once somebody else has changed it, only the page can say what there is now. */
export function HrPayYesSheet({ title, about, follows, label, danger = false, done, request, notDone, sendAs, sender, onClose }: Props) {
  const { problem, changed, unknown, sending, submit } = useHrWindow([], { noAnswer: noAnswerText(true) });
  const [isOver, setOver] = useState(false);

  const send = () =>
    submit({}, async () => {
      const sent = await sender.send<unknown>([sendAs], request);
      if (!sent) return STILL_SENDING;
      const why = notDone?.(sent.data) ?? null;
      if (why !== null) {
        setOver(true);
        return why;
      }
      showToast(done);
      onClose();
    });

  return (
    <HrSheet
      title={title}
      subtitle={about}
      busy={sending}
      endIsNew={problem.window}
      onClose={onClose}
      footer={
        <>
          <Button label="Go back" variant="secondary" size="sm" disabled={sending} onPress={onClose} />
          <Button label={label} variant={danger ? 'danger' : 'primary'} size="sm" loading={sending} disabled={isOver || changed !== null} onPress={() => void send()} />
        </>
      }
    >
      {follows.map((text) => <HrSheetText key={text}>{text}</HrSheetText>)}
      {/* A proposal comes back with an answer also when somebody was faster, or when the try before was stored after all. */}
      {problem.window ? <HrSheetText tone="problem">{changed ? `${changed} ${unknown ? `${OWN_CHANGE} ` : ''}Close this window to see the change, then open it again.` : isOver && unknown ? `${problem.window} ${OWN_CHANGE} Close this window to see it.` : problem.window}</HrSheetText> : null}
    </HrSheet>
  );
}
