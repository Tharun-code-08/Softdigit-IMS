import { useState } from 'react';
import { HrItem } from '@/components/hr/HrParts';
import { HrFacts, HrSheet, HrSheetText } from '@/components/hr/HrSheet';
import { Button } from '@/components/ui';
import type { HrSender } from '@/hooks/use-hr-answers';
import { useHrWindow } from '@/hooks/use-hr-window';
import { invitedOutcome, NO_MESSAGE_SENT } from '@/lib/hr/login-text';
import type { InviteResult } from '@/lib/hr/login-types';
import { people } from '@/lib/hr/payroll-format';
import { STILL_SENDING } from '@/lib/hr/save-problem';

/** Two hundred people take longer than one. */
const MANY_MS = 120_000;

/** Asks once, invites everybody named, and says for each one who was not invited why. The website's InviteDialog. */
export function HrInviteSheet({ people: named, sender, onInvited, onClose }: { people: readonly { id: string; name: string }[]; sender: HrSender; /** An answer came: nobody is chosen any more. */ onInvited: () => void; onClose: () => void }) {
  // Those at the moment of asking: the choice in the list ends with the answer.
  const [asked] = useState(named);
  const [results, setResults] = useState<InviteResult[] | null>(null);
  const { problem, sending, submit } = useHrWindow();

  const send = () =>
    submit({}, async () => {
      const sent = await sender.send<{ results: InviteResult[] }>(['invite'], { path: '/staff-logins/invite', body: { employeeIds: asked.map(({ id }) => id) }, timeoutMs: MANY_MS });
      if (!sent) return STILL_SENDING;
      setResults(sent.data.results);
      onInvited();
    });

  if (results) {
    const { title, text, notInvited, refused } = invitedOutcome(asked, results);
    return (
      <HrSheet title={title} subtitle={text} onClose={onClose} footer={<Button label="Done" size="sm" onPress={onClose} />}>
        {notInvited ? <HrSheetText tone="warning">{notInvited}</HrSheetText> : null}
        {refused.map(({ id, name, why }, index) => (
          <HrItem key={id} first={index === 0}>
            <HrFacts heading lines={[name]} />
            <HrSheetText tone="problem">{why}</HrSheetText>
          </HrItem>
        ))}
      </HrSheet>
    );
  }

  return (
    <HrSheet
      title={`Invite ${people(asked.length)} to the phone app?`}
      subtitle="Each person can then sign in with the mobile number on their record."
      busy={sending}
      problem={problem.window}
      onClose={onClose}
      footer={
        <>
          <Button label="Go back" variant="secondary" size="sm" disabled={sending} onPress={onClose} />
          <Button label="Invite" size="sm" loading={sending} onPress={() => void send()} />
        </>
      }
    >
      <HrSheetText tone="warning">{`The invitation works for 72 hours. ${NO_MESSAGE_SENT}`}</HrSheetText>
      {/* By name: some of them may not be on screen any more after a search or a filter. */}
      <HrFacts lines={asked.map(({ name }) => name)} />
    </HrSheet>
  );
}
