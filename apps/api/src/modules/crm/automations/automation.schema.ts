import { z } from 'zod';

/**
 * An automation: when something happens, if the lead fits, these steps. The steps are a tree (a choice has its own
 * steps), so a run can never go round in circles. It lives in the CRM setup, with its drafts, publishing and going back.
 */
export const AUTOMATION_TRIGGERS = {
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
  /** A series (#1175): it ends by itself as soon as the person answers or asks for no more. */
  by_hand: 'Staff put a lead into it',
} as const;
export type TriggerType = keyof typeof AUTOMATION_TRIGGERS;

/** What a condition reads of the lead. */
export const CONDITION_FIELDS = ['source', 'status', 'temperature', 'city', 'product_group', 'budget', 'owner', 'label', 'replied'] as const;
export const conditionSchema = z
  .strictObject({
    field: z.enum(CONDITION_FIELDS),
    is: z.enum(['equals', 'not', 'at_least', 'empty', 'filled']),
    value: z.string().trim().max(100).default(''),
  })
  // Half a condition would never be true, or with "not" nearly always.
  .superRefine((one, ctx) => {
    if (one.is === 'empty' || one.is === 'filled') return;
    if (!one.value) ctx.addIssue({ code: 'custom', path: ['value'], message: 'Give every condition a value' });
    else if (one.is === 'at_least' && (one.field !== 'budget' || !Number.isFinite(Number(one.value)))) ctx.addIssue({ code: 'custom', path: ['value'], message: 'Only a budget can be "at least", with a number' });
  });
export type Condition = z.infer<typeof conditionSchema>;

const key = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, 'Use small letters, digits and _');
const uuid = z.string().uuid();
/** A wait of up to 60 days. */
const minutes = z.number().int().min(1).max(86_400);

export const ACTIONS = ['assign', 'status', 'task', 'notify', 'label', 'points', 'approval', 'message', 'email', 'webhook'] as const;
export const actionSchema = z.discriminatedUnion('action', [
  /** To the person the assignment rules name, or to this person. */
  z.strictObject({ kind: z.literal('do'), action: z.literal('assign'), to: z.union([z.literal('rule'), uuid]) }),
  z.strictObject({ kind: z.literal('do'), action: z.literal('status'), statusKey: key }),
  z.strictObject({ kind: z.literal('do'), action: z.literal('task'), title: z.string().trim().min(1).max(200), inMinutes: z.number().int().min(0).max(86_400) }),
  z.strictObject({ kind: z.literal('do'), action: z.literal('notify'), who: z.union([z.literal('owner'), uuid]), text: z.string().trim().min(1).max(200) }),
  z.strictObject({ kind: z.literal('do'), action: z.literal('label'), label: z.string().trim().min(1).max(40) }),
  z.strictObject({ kind: z.literal('do'), action: z.literal('points'), points: z.number().int().min(-100).max(100) }),
  z.strictObject({ kind: z.literal('do'), action: z.literal('approval'), approverId: uuid, text: z.string().trim().min(1).max(200) }),
  /** An approved WhatsApp message without blanks. */
  z.strictObject({ kind: z.literal('do'), action: z.literal('message'), templateId: uuid }),
  /** One of the company's email texts. An offer needs a yes to offers by email, anything else a yes to service messages. */
  z.strictObject({ kind: z.literal('do'), action: z.literal('email'), templateId: uuid, purpose: z.enum(['PROMOTION', 'SERVICE']) }),
  /** Calls another system, through a saved connection. */
  z.strictObject({ kind: z.literal('do'), action: z.literal('webhook'), connection: z.string().trim().min(1).max(80), path: z.string().trim().max(200).default('') }),
]);
export type ActionStep = z.infer<typeof actionSchema>;

export type Step =
  | { kind: 'wait'; minutes: number; workingHours: boolean }
  /** Until they answer, or for this long. With `stopIfAnswered` the rest is only for who did not answer. */
  | { kind: 'wait_reply'; minutes: number; workingHours: boolean; stopIfAnswered?: boolean }
  | { kind: 'if'; all: Condition[]; then: Step[]; otherwise: Step[] }
  | { kind: 'stop' }
  | ActionStep;

export const stepSchema: z.ZodType<Step> = z.lazy(() =>
  z.union([
    z.strictObject({ kind: z.literal('wait'), minutes, workingHours: z.boolean().default(false) }),
    z.strictObject({ kind: z.literal('wait_reply'), minutes, workingHours: z.boolean().default(false), stopIfAnswered: z.boolean().optional() }),
    z.strictObject({ kind: z.literal('if'), all: z.array(conditionSchema).min(1).max(5), then: z.array(stepSchema).max(20), otherwise: z.array(stepSchema).max(20).default([]) }),
    z.strictObject({ kind: z.literal('stop') }),
    actionSchema,
  ]),
) as z.ZodType<Step>;

/** A series is an automation that only staff start. */
export const isSeries = (automation: Pick<Automation, 'trigger'>): boolean => automation.trigger.type === 'by_hand';

export const MOST_STEPS = 30;
export const MOST_DEPTH = 3;

/** How many steps there are and how deep the choices go. */
export function measure(steps: Step[], depth = 1): { count: number; depth: number } {
  let count = 0;
  let deepest = depth;
  for (const step of steps) {
    count += 1;
    if (step.kind !== 'if') continue;
    for (const branch of [step.then, step.otherwise]) {
      const inner = measure(branch, depth + 1);
      count += inner.count;
      if (branch.length > 0) deepest = Math.max(deepest, inner.depth);
    }
  }
  return { count, depth: deepest };
}

/** Every step, also those of the choices. */
export const allSteps = (steps: Step[]): Step[] => steps.flatMap((step) => (step.kind === 'if' ? [step, ...allSteps(step.then), ...allSteps(step.otherwise)] : [step]));

export const automationSchema = z
  .strictObject({
    key,
    name: z.string().trim().min(1).max(80),
    active: z.boolean(),
    trigger: z.strictObject({
      type: z.enum(Object.keys(AUTOMATION_TRIGGERS) as [TriggerType, ...TriggerType[]]),
      /** A status or stage it must change to, or which date: needed_by or expected_on. Empty: any. */
      to: z.string().trim().max(40).default(''),
    }),
    /** The lead must fit all of these for a run to start. */
    when: z.array(conditionSchema).max(5).default([]),
    steps: z.array(stepSchema).min(1).max(20),
    /** Set by publishing: since when it has been on. Nothing older starts it. */
    activeSince: z.iso.datetime().nullable().default(null),
  })
  .superRefine((automation, ctx) => {
    const size = measure(automation.steps);
    if (size.count > MOST_STEPS) ctx.addIssue({ code: 'custom', path: ['steps'], message: `"${automation.name}" has more than ${MOST_STEPS} steps` });
    if (size.depth > MOST_DEPTH) ctx.addIssue({ code: 'custom', path: ['steps'], message: `"${automation.name}" has choices inside choices more than ${MOST_DEPTH} deep` });
  });
export type Automation = z.infer<typeof automationSchema>;

type Stamped = { features: { automations: boolean }; automations: Automation[] };
/** Each automation keeps the moment it was switched on through later publishes, so nothing is missed and nothing old starts it. */
export function stampAutomations<T extends Stamped>(before: Stamped, next: T, now: Date): T {
  const on = new Map(before.features.automations ? before.automations.filter((one) => one.active && one.activeSince).map((one) => [one.key, one.activeSince]) : []);
  return { ...next, automations: next.automations.map((one) => ({ ...one, activeSince: next.features.automations && one.active ? (on.get(one.key) ?? now.toISOString()) : null })) };
}

/** When the company works: waits and messages can keep to it. */
export const workingHoursSchema = z
  .strictObject({
    /** 0 is Sunday. */
    days: z.array(z.number().int().min(0).max(6)).min(1).max(7),
    from: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    to: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    holidays: z.array(z.iso.date()).max(100),
  })
  .refine((hours) => hours.from < hours.to, { message: 'Working hours end after they start' });
export type WorkingHours = z.infer<typeof workingHoursSchema>;
export const STARTING_HOURS: WorkingHours = { days: [1, 2, 3, 4, 5, 6], from: '09:30', to: '19:00', holidays: [] };
