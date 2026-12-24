import { useState } from 'react';
import { useTakeBackCheckInRule, type PersonCheckInRule, type PersonCheckInRules } from '@/hooks/use-check-in-rules';
import { showActionSuccess } from '@/lib/action-feedback';
import { formatDate } from '../data/dates';
import { NO_PROBLEM, saveProblem } from '../roster/save-problem';
import { Banner } from '../ui/basics';
import { Confirm } from '../ui/dialogs';
import { ruleText } from './check-in-text';

type Props = { employeeId: string; name: string; rule: PersonCheckInRule; homeShop: PersonCheckInRules['homeShop']; onClose: () => void };

export function TakeBackCheckInDialog({ employeeId, name, rule, homeShop, onClose }: Props) {
  const takeBack = useTakeBackCheckInRule(employeeId);
  const [problem, setProblem] = useState(NO_PROBLEM);

  async function submit() {
    setProblem(NO_PROBLEM);
    try {
      await takeBack.mutateAsync(rule.id);
      showActionSuccess({ message: 'Change taken back' });
      onClose();
    } catch (err: unknown) {
      setProblem(saveProblem(err, []));
    }
  }

  return (
    <Confirm
      title="Take back this change?"
      subtitle={name}
      confirmLabel="Take back"
      busyLabel="Taking back"
      cancelLabel="Go back"
      danger
      busy={takeBack.isPending}
      onClose={onClose}
      onConfirm={() => void submit()}
    >
      <p className="hr-body">From {formatDate(rule.from)} it was to be “{ruleText(rule, homeShop)}”. Without this change it stays as it is before that day.</p>
      {problem.window && <Banner tone="danger" title={problem.window} />}
    </Confirm>
  );
}
