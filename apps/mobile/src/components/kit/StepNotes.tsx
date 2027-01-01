import { RefusalText } from '@/components/RefusalText';
import { Panel } from '@/components/kit/Panel';
import { Button } from '@/components/ui';
import type { StepHandle } from '@/hooks/use-step';
import { STEP_UNKNOWN } from '@/lib/kit/step-rules';

/** What became of a step (hooks/use-step), right over its button: why it was refused, or that it is not known yet. */
export function StepNotes({ step }: { step: StepHandle }) {
  const { refusal, other, unknown, busy } = step;
  if (unknown) {
    return (
      <Panel title={STEP_UNKNOWN.title} text={unknown.hasTrace ? STEP_UNKNOWN.text : STEP_UNKNOWN.withoutTrace} note={unknown.note}>
        {/* An email cannot be seen in the record: there is nothing to look up. */}
        {unknown.hasTrace ? <Button label="Check" variant="secondary" size="sm" onPress={() => void step.check()} disabled={busy !== null} loading={busy !== null} /> : null}
      </Panel>
    );
  }
  if (other) return <Panel title="Somebody else was faster" text={other} />;
  return <RefusalText refusal={refusal} />;
}
