import type { ActionStep, Automation, AutomationStep, Condition, ConditionField, TriggerType } from '../types';

export const TRIGGERS: Record<TriggerType, string> = {
  lead_created: 'A new lead arrives',
  lead_assigned: 'A lead is given to somebody',
  status_changed: 'The status of a lead changes',
  message_received: 'A message comes in',
  form_sent: 'A form is sent',
  no_answer: 'A call is not answered',
  follow_up_late: 'A follow-up is late',
  date_reached: 'A date is reached',
  deal_stage: 'A deal changes its stage',
  quotation_sent: 'A quotation is sent',
  quotation_accepted: 'A quotation is accepted',
  quotation_expired: 'A quotation runs out',
  order_created: 'An order is made',
  by_hand: 'Staff put a lead into it (a series)',
};
export const DATES = { needed_by: 'The date the customer needs it', expected_on: 'The date a deal is expected' } as const;

/** What a condition looks at, and how. */
export const FIELDS: Record<ConditionField, string> = { source: 'the source', status: 'the status', temperature: 'the temperature', city: 'the city', product_group: 'the product group', budget: 'the budget', owner: 'the owner', label: 'a label', replied: 'they answered' };
export const TESTS: Record<Condition['is'], string> = { equals: 'is', not: 'is not', at_least: 'is at least', empty: 'is empty', filled: 'is filled' };
export const testsOf = (field: ConditionField) => (Object.keys(TESTS) as Condition['is'][]).filter((one) => (one === 'at_least' ? field === 'budget' : field !== 'replied' || one === 'equals'));
/** As the server takes them. */
export const MOST = { conditions: 5, depth: 3, steps: 30 } as const;

export const STEPS = {
  wait: 'Wait', wait_reply: 'Wait for their answer', if: 'Only if, otherwise', stop: 'Stop here',
  assign: 'Give the lead to somebody', status: 'Change the status', task: 'Plan a follow-up', notify: 'Tell a person', label: 'Add a label', points: 'Add points', approval: 'Ask somebody for a yes', message: 'Send a WhatsApp message', email: 'Send an email',
} as const;
export type StepChoice = keyof typeof STEPS;

export const everyStep = (steps: AutomationStep[]): AutomationStep[] => steps.flatMap((step) => (step.kind === 'if' ? [step, ...everyStep(step.then), ...everyStep(step.otherwise)] : [step]));
/** One that calls another system is SoftDigit's: the owner names it and switches it. */
export const callsOut = ({ steps }: Automation): boolean => everyStep(steps).some((step) => step.kind === 'do' && step.action === 'webhook');

export const newCondition = (): Condition => ({ field: 'source', is: 'equals', value: '' });

export function newStep(choice: StepChoice): AutomationStep {
  if (choice === 'wait') return { kind: choice, minutes: 1440, workingHours: true };
  if (choice === 'wait_reply') return { kind: choice, minutes: 120, workingHours: true, stopIfAnswered: true };
  if (choice === 'if') return { kind: choice, all: [newCondition()], then: [], otherwise: [] };
  if (choice === 'stop') return { kind: choice };
  if (choice === 'assign') return { kind: 'do', action: 'assign', to: 'rule' };
  if (choice === 'status') return { kind: 'do', action: 'status', statusKey: '' };
  if (choice === 'task') return { kind: 'do', action: 'task', title: 'Call them', inMinutes: 60 };
  if (choice === 'notify') return { kind: 'do', action: 'notify', who: 'owner', text: '' };
  if (choice === 'label') return { kind: 'do', action: 'label', label: '' };
  if (choice === 'points') return { kind: 'do', action: 'points', points: 10 };
  if (choice === 'approval') return { kind: 'do', action: 'approval', approverId: '', text: '' };
  if (choice === 'email') return { kind: 'do', action: 'email', templateId: '', purpose: 'PROMOTION' };
  return { kind: 'do', action: 'message', templateId: '' };
}

const filled = (step: ActionStep): boolean => {
  if (step.action === 'status') return Boolean(step.statusKey);
  if (step.action === 'task') return Boolean(step.title.trim());
  if (step.action === 'notify') return Boolean(step.who && step.text.trim());
  if (step.action === 'label') return Boolean(step.label.trim());
  if (step.action === 'points') return Number.isInteger(step.points) && Math.abs(step.points) <= 100;
  if (step.action === 'approval') return Boolean(step.approverId && step.text.trim());
  if (step.action === 'message' || step.action === 'email') return Boolean(step.templateId);
  return true;
};

export const conditionsFilled = (conditions: Condition[]): boolean =>
  conditions.every((one) => one.is === 'empty' || one.is === 'filled' || (one.value.trim() !== '' && (one.is !== 'at_least' || Number.isFinite(Number(one.value)))));

export const everyStepFilled = (steps: AutomationStep[]): boolean =>
  steps.every((step) => (step.kind === 'do' ? filled(step) : step.kind === 'if' ? step.all.length > 0 && conditionsFilled(step.all) && everyStepFilled(step.then) && everyStepFilled(step.otherwise) : step.kind === 'stop' || step.minutes >= 1));

/** What is missing in one automation, in words for the person. */
export function automationProblem(one: Automation): string | null {
  const name = one.name.trim() || 'the automation without a name';
  if (!one.name.trim() || one.steps.length === 0 || !everyStepFilled(one.steps)) return `Fill in every step of "${name}"`;
  if (!conditionsFilled(one.when)) return `Fill in every condition of "${name}"`;
  if (one.trigger.type === 'date_reached' && !one.trigger.to) return `Choose which date starts "${name}"`;
  return everyStep(one.steps).length > MOST.steps ? `"${name}" has more than ${MOST.steps} steps` : null;
}

export const READY: { name: string; trigger: TriggerType; steps: AutomationStep[] }[] = [
  { name: 'Call a new lead within an hour', trigger: 'lead_created', steps: [{ kind: 'do', action: 'task', title: 'Call the new lead', inMinutes: 60 }] },
  { name: 'Try again after an unanswered call', trigger: 'no_answer', steps: [{ kind: 'do', action: 'task', title: 'Call again', inMinutes: 1440 }] },
  { name: 'Follow up on a quotation', trigger: 'quotation_sent', steps: [{ kind: 'wait', minutes: 2880, workingHours: true }, { kind: 'do', action: 'task', title: 'Ask about the quotation', inMinutes: 0 }] },
];
