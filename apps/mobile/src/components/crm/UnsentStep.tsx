import { router, type Href } from 'expo-router';
import { Buttons, Section, Statuses, Words } from '@/components/kit/Parts';
import { SheetText } from '@/components/kit/Sheet';
import { Button } from '@/components/ui';
import { leadPage } from '@/lib/crm/crm-links';
import { stepTitle, type Step } from '@/lib/crm/steps';
import { whenText } from '@/lib/crm/when';
import { STEP_STATUS } from '@/lib/queue-words';

/** What somebody did in the CRM and the server does not have yet, on the page "Not sent yet". */
export function UnsentStep({ step, isClosed, canSend, isBusy, isSending, onSendAgain, onDelete }: {
  step: Step;
  /** The CRM is not open to them now: its pages do not open, and nothing of it is sent. */
  isClosed: boolean;
  canSend: boolean;
  /** Something on the page is being done. */
  isBusy: boolean;
  isSending: boolean;
  onSendAgain: () => void;
  onDelete: () => void;
}) {
  const { leadId, body, state, error, savedAt } = step;
  const isRefused = state === 'conflict';
  return (
    <Section>
      <Words tone="strong">{stepTitle(step)}</Words>
      <Words tone="muted">{whenText(new Date(savedAt).toISOString())}</Words>
      {typeof body.note === 'string' ? <Words>{body.note}</Words> : null}
      <Statuses statuses={[STEP_STATUS[state]]} />
      {isRefused && error ? <SheetText tone="problem">{error}</SheetText> : null}
      <Buttons>
        {leadId && !isClosed ? <Button label="Open the lead" variant="secondary" size="sm" fullWidth={false} onPress={() => router.push(leadPage(leadId) as Href)} /> : null}
        {isRefused && !isClosed ? <Button label="Send again" variant="secondary" size="sm" fullWidth={false} onPress={onSendAgain} loading={isSending} disabled={isBusy || !canSend} /> : null}
        <Button label="Delete" variant="ghost" size="sm" fullWidth={false} accessibilityLabel={`Delete ${stepTitle(step)}`} onPress={onDelete} disabled={isBusy} />
      </Buttons>
    </Section>
  );
}
