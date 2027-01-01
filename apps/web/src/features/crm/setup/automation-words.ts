import type { ActionStep, Automation, AutomationStep, Condition, ConditionField, TriggerType } from '../types';

export const TRIGGERS: Record<TriggerType, string> = {
  lead_created: 'A new lead arrives',
  lead_assigned: 'A lead is given to somebody',
  status_changed: 'The status of a lead changes',
  message_received: 'A message comes in',
  form_sent: 'A form is sent',
  no_answer: 'A call is not answered',
  follow_up_late: 'A follow-up is late',
  date_reached: 'The date the customer needs it is reached',
  deal_stage: 'A deal changes its stage',
  quotation_sent: 'A quotation is sent',
  quotation_accepted: 'A quotation is accepted',
  quotation_expired: 'A quotation runs out',
  order_created: 'An order is made',
  by_hand: 'Staff put a lead into it (a series)',
};

export const STEPS = { wait: 'Wait', wait_reply: 'Wait, and go on only if they do not answer', assign: 'Give the lead to somebody', status: 'Change the status', task: 'Plan a follow-up', notify: 'Tell a person', label: 'Add a label', message: 'Send a WhatsApp message', email: 'Send an email' } as const;
export type StepChoice = keyof typeof STEPS;

/** The conditions the owner's form can set. */
export const ONLY = { source: 'the source is', city: 'the city is', product_group: 'the product group is', temperature: 'the temperature is', budget: 'the budget is at least' } as const;
export type OnlyField = keyof typeof ONLY;

/** Whether the owner's form can show all of it. A choice, a second condition or a rarer step is SoftDigit's. */
export function isSimple({ when, steps, trigger }: Automation): boolean {
  // "is not" shown as "is" would say the opposite: only the test the form itself makes.
  const shown = (one: Condition) => one.field in (ONLY satisfies Partial<Record<ConditionField, string>>) && one.is === (one.field === 'budget' ? 'at_least' : 'equals');
  if (when.length > 1 || (when[0] && !shown(when[0]))) return false;
  if (trigger.type === 'deal_stage' || (trigger.type === 'date_reached' && trigger.to !== 'needed_by')) return false;
  // A wait that goes on whether or not they answered needs a choice after it, which this form does not have.
  return steps.every((step) => (step.kind === 'do' ? step.action in STEPS : step.kind === 'wait' || (step.kind === 'wait_reply' && step.stopIfAnswered === true)));
}

export function newStep(choice: StepChoice): AutomationStep {
  if (choice === 'wait') return { kind: choice, minutes: 1440, workingHours: true };
  if (choice === 'wait_reply') return { kind: choice, minutes: 120, workingHours: true, stopIfAnswered: true };
  if (choice === 'assign') return { kind: 'do', action: 'assign', to: 'rule' };
  if (choice === 'status') return { kind: 'do', action: 'status', statusKey: '' };
  if (choice === 'task') return { kind: 'do', action: 'task', title: 'Call them', inMinutes: 60 };
  if (choice === 'notify') return { kind: 'do', action: 'notify', who: 'owner', text: '' };
  if (choice === 'label') return { kind: 'do', action: 'label', label: '' };
  if (choice === 'email') return { kind: 'do', action: 'email', templateId: '', purpose: 'PROMOTION' };
  return { kind: 'do', action: 'message', templateId: '' };
}

const filled = (step: ActionStep): boolean => {
  if (step.action === 'status') return Boolean(step.statusKey);
  if (step.action === 'task') return Boolean(step.title.trim());
  if (step.action === 'notify') return Boolean(step.who && step.text.trim());
  if (step.action === 'label') return Boolean(step.label.trim());
  if (step.action === 'message' || step.action === 'email') return Boolean(step.templateId);
  return true;
};

export const conditionsFilled = (conditions: Condition[]): boolean =>
  conditions.every((one) => one.is === 'empty' || one.is === 'filled' || (one.value.trim() !== '' && (one.is !== 'at_least' || Number.isFinite(Number(one.value)))));

export const everyStepFilled = (steps: AutomationStep[]): boolean =>
  steps.every((step) => (step.kind === 'do' ? filled(step) : step.kind === 'if' ? conditionsFilled(step.all) && everyStepFilled(step.then) && everyStepFilled(step.otherwise) : step.kind === 'stop' || step.minutes >= 1));

export const READY: { name: string; trigger: TriggerType; steps: AutomationStep[] }[] = [
  { name: 'Call a new lead within an hour', trigger: 'lead_created', steps: [{ kind: 'do', action: 'task', title: 'Call the new lead', inMinutes: 60 }] },
  { name: 'Try again after an unanswered call', trigger: 'no_answer', steps: [{ kind: 'do', action: 'task', title: 'Call again', inMinutes: 1440 }] },
  { name: 'Follow up on a quotation', trigger: 'quotation_sent', steps: [{ kind: 'wait', minutes: 2880, workingHours: true }, { kind: 'do', action: 'task', title: 'Ask about the quotation', inMinutes: 0 }] },
];
