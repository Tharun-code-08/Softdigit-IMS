import type { CrmActionStep, CrmAutomation, CrmCondition, CrmConditionField, CrmStep, CrmTriggerType } from './crm-setup-api';

/** The words of an automation, its ready-made starts, and what the API would refuse. */
export const TRIGGERS: Record<CrmTriggerType, string> = {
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

export const DATES = { needed_by: 'The date the customer needs it', expected_on: 'The expected date of the sale' } as const;

export const FIELDS: Record<CrmConditionField, string> = { source: 'Source', status: 'Status', temperature: 'Temperature', city: 'City', product_group: 'Product group', budget: 'Budget', owner: 'Owner', label: 'Label', replied: 'They answered' };

export const TESTS = { equals: 'is', not: 'is not', at_least: 'is at least', empty: 'is empty', filled: 'is filled' } as const;

export type StepChoice = 'wait' | 'wait_reply' | 'if' | 'stop' | CrmActionStep['action'];

export const STEP_NAMES: Record<StepChoice, string> = {
  wait: 'Wait',
  wait_reply: 'Wait for their answer',
  if: 'Choice: if / else',
  stop: 'Stop',
  assign: 'Give the lead to somebody',
  status: 'Change the status',
  task: 'Plan a follow-up',
  notify: 'Tell a person',
  label: 'Add a label',
  points: 'Add points',
  approval: 'Ask for a yes',
  message: 'Send a WhatsApp message',
  email: 'Send an email',
  webhook: 'Call another system',
};

export const choiceOf = (step: CrmStep): StepChoice => (step.kind === 'do' ? step.action : step.kind);

export function newStep(choice: StepChoice): CrmStep {
  if (choice === 'wait') return { kind: choice, minutes: 1440, workingHours: false };
  if (choice === 'wait_reply') return { kind: choice, minutes: 1440, workingHours: false, stopIfAnswered: true };
  if (choice === 'if') return { kind: 'if', all: [{ field: 'replied', is: 'equals', value: 'no' }], then: [], otherwise: [] };
  if (choice === 'stop') return { kind: 'stop' };
  if (choice === 'assign') return { kind: 'do', action: 'assign', to: 'rule' };
  if (choice === 'status') return { kind: 'do', action: 'status', statusKey: '' };
  if (choice === 'task') return { kind: 'do', action: 'task', title: 'Call them', inMinutes: 60 };
  if (choice === 'notify') return { kind: 'do', action: 'notify', who: 'owner', text: '' };
  if (choice === 'label') return { kind: 'do', action: 'label', label: '' };
  if (choice === 'points') return { kind: 'do', action: 'points', points: 10 };
  if (choice === 'approval') return { kind: 'do', action: 'approval', approverId: '', text: '' };
  if (choice === 'message') return { kind: 'do', action: 'message', templateId: '' };
  if (choice === 'email') return { kind: 'do', action: 'email', templateId: '', purpose: 'PROMOTION' };
  return { kind: 'do', action: 'webhook', connection: '', path: '' };
}

type Ready = { name: string; trigger: CrmTriggerType; steps: CrmStep[] };
export const READY: Ready[] = [
  { name: 'Call a new lead within an hour', trigger: 'lead_created', steps: [{ kind: 'do', action: 'task', title: 'Call the new lead', inMinutes: 60 }] },
  { name: 'Try again after an unanswered call', trigger: 'no_answer', steps: [{ kind: 'do', action: 'task', title: 'Call again', inMinutes: 1440 }] },
  { name: 'Follow up on a quotation', trigger: 'quotation_sent', steps: [{ kind: 'wait', minutes: 2880, workingHours: true }, { kind: 'do', action: 'task', title: 'Ask about the quotation', inMinutes: 0 }] },
];

export const automationOf = (key: string, ready: Ready | null, name: string): CrmAutomation => ({
  key,
  name,
  active: false,
  trigger: { type: ready?.trigger ?? 'lead_created', to: '' },
  when: [],
  steps: ready?.steps ?? [newStep('task')],
  activeSince: null,
});

const everyStep = (steps: CrmStep[]): CrmStep[] => steps.flatMap((step) => (step.kind === 'if' ? [step, ...everyStep(step.then), ...everyStep(step.otherwise)] : [step]));

const half = (one: CrmCondition) => one.is !== 'empty' && one.is !== 'filled' && (one.value.trim() === '' || (one.is === 'at_least' && !Number.isFinite(Number(one.value))));

function unfinished(step: CrmStep): boolean {
  if (step.kind === 'if') return step.all.some(half);
  if (step.kind === 'wait' || step.kind === 'wait_reply') return !Number.isInteger(step.minutes) || step.minutes < 1 || step.minutes > 86_400;
  if (step.kind !== 'do') return false;
  if (step.action === 'status') return !step.statusKey;
  if (step.action === 'task') return !step.title.trim();
  if (step.action === 'notify') return !step.who || !step.text.trim();
  if (step.action === 'label') return !step.label.trim();
  if (step.action === 'points') return !Number.isInteger(step.points) || Math.abs(step.points) > 100;
  if (step.action === 'approval') return !step.approverId || !step.text.trim();
  if (step.action === 'message' || step.action === 'email') return !step.templateId;
  if (step.action === 'webhook') return !step.connection;
  return !step.to;
}

export function automationProblems(automations: CrmAutomation[]): string[] {
  return automations.flatMap((one, at) => {
    const name = one.name.trim() || `Automation ${at + 1}`;
    const steps = everyStep(one.steps);
    return [
      !one.name.trim() && `Give automation ${at + 1} a name.`,
      one.steps.length === 0 && `"${name}" has no step.`,
      steps.length > 30 && `"${name}" has more than 30 steps.`,
      steps.some(unfinished) && `Fill in every step of "${name}".`,
      one.when.some(half) && `Fill in every condition of "${name}".`,
    ].filter((problem): problem is string => problem !== false);
  });
}
