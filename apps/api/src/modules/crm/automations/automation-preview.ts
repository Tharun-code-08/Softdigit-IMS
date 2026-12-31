import type { CrmSetup } from '../setup/crm-setup.schema';
import type { ActionStep, Automation, Step } from './automation.schema';
import { holds, inWords, type Facts } from './automation-steps';

/** Names for what a step only holds the id of. */
export type Names = { person: (id: string) => string; template: (id: string) => string };
export type Preview = {
  /** Whether a lead like this one starts it. */
  starts: boolean;
  /** Each condition of the start, with yes or no. */
  because: string[];
  /** What it would do, in order. Nothing is written or sent. */
  steps: string[];
};

export function howLong(minutes: number): string {
  const [size, word] = minutes % 1440 === 0 ? [1440, 'day'] : minutes % 60 === 0 ? [60, 'hour'] : [1, 'minute'];
  const count = minutes / size;
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

function sayAction(step: ActionStep, setup: CrmSetup, names: Names): string {
  if (step.action === 'assign') return step.to === 'rule' ? 'Would give the lead by the assignment rules' : `Would give the lead to ${names.person(step.to)}`;
  if (step.action === 'status') return `Would set the status to ${setup.statuses.find((one) => one.key === step.statusKey)?.name ?? step.statusKey}`;
  if (step.action === 'task') return `Would plan a follow-up ${step.inMinutes === 0 ? 'now' : `in ${howLong(step.inMinutes)}`}: ${step.title}`;
  if (step.action === 'notify') return `Would tell ${step.who === 'owner' ? 'the owner of the lead' : names.person(step.who)}: ${step.text}`;
  if (step.action === 'label') return `Would add the label ${step.label}`;
  if (step.action === 'points') return `Would ${step.points < 0 ? 'take off' : 'add'} ${Math.abs(step.points)} points`;
  if (step.action === 'approval') return `Would ask ${names.person(step.approverId)} to say yes: ${step.text}`;
  if (step.action === 'message') return `Would send the WhatsApp message "${names.template(step.templateId)}", if the lead agreed to it`;
  return `Would call the connection ${step.connection}`;
}

/** Walks the steps for a lead like this one. A choice takes the way the lead would take now. */
export function preview(automation: Automation, facts: Facts, setup: CrmSetup, names: Names): Preview {
  const because = automation.when.map((one) => `${holds(one, facts) ? 'Yes' : 'No'}: ${inWords(one)}`);
  const starts = automation.when.every((one) => holds(one, facts));
  const steps: string[] = [];
  /** False once a stop step is reached: nothing after it happens, in this list or in the ones around it. */
  const walk = (list: Step[]): boolean => {
    for (const step of list) {
      if (step.kind === 'stop') {
        steps.push('Stops here');
        return false;
      }
      if (step.kind === 'wait') steps.push(`Would wait ${howLong(step.minutes)}${step.workingHours ? ', then for working hours' : ''}`);
      else if (step.kind === 'wait_reply') steps.push(`Would wait for their answer, up to ${howLong(step.minutes)}`);
      else if (step.kind === 'if') {
        const yes = step.all.every((one) => holds(one, facts));
        steps.push(`Choice, ${yes ? 'yes' : 'no'}: ${step.all.map(inWords).join(' and ')}`);
        if (!walk(yes ? step.then : step.otherwise)) return false;
      } else steps.push(sayAction(step, setup, names));
    }
    return true;
  };
  if (starts) walk(automation.steps);
  return { starts, because, steps };
}
