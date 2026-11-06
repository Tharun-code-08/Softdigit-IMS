import { Injectable } from '@nestjs/common';
import { ConditionSpec } from '../graph/graph-types';
import { OPEN_CONTRACT, type Contract } from './contract';

/**
 * Pluggable Condition registry (Plan §5). A Condition answers a yes/no about the
 * current facts; CONDITION nodes reference one by `type`. New conditions register
 * here without touching the engine — the open/closed principle in practice.
 */
export interface ConditionFacts {
  readonly invoicePaid: boolean;
  readonly customerReplied: boolean;
  readonly now: Date;
  readonly amount?: number;
  readonly daysOverdue?: number;
  /** Arbitrary named booleans (e.g. approvalReceived). */
  readonly flags?: Readonly<Record<string, boolean>>;
}

export interface WorkflowCondition {
  readonly type: string;
  /** Version and parameters (#190); without one, the condition takes any parameters. */
  readonly contract?: Contract;
  evaluate(facts: ConditionFacts, params?: Readonly<Record<string, unknown>>): boolean;
}

const num = (v: unknown): number | null => (typeof v === 'number' ? v : null);
const none = (description: string): Contract => ({ version: 1, strict: true, params: {}, description });
const threshold = (description: string): Contract => ({
  version: 1,
  strict: true,
  description,
  params: { value: { type: 'number', required: true, description: 'The threshold' } },
});

/** The code-owned default conditions (Plan §5 examples). */
export const BUILTIN_CONDITIONS: readonly WorkflowCondition[] = [
  { type: 'invoice.paid', contract: none('The invoice is paid.'), evaluate: (f) => f.invoicePaid },
  { type: 'customer.replied', contract: none('The customer replied.'), evaluate: (f) => f.customerReplied },
  {
    type: 'amount.gt',
    contract: threshold('The amount due is greater than value.'),
    evaluate: (f, p) => f.amount != null && num(p?.value) != null && f.amount > (num(p?.value) as number),
  },
  {
    type: 'amount.gte',
    contract: threshold('The amount due is at least value.'),
    evaluate: (f, p) => f.amount != null && num(p?.value) != null && f.amount >= (num(p?.value) as number),
  },
  {
    type: 'daysOverdue.gte',
    contract: threshold('The invoice is at least value days overdue.'),
    evaluate: (f, p) => f.daysOverdue != null && num(p?.value) != null && f.daysOverdue >= (num(p?.value) as number),
  },
  { type: 'officeHours', contract: none('Within office hours (about 09:00 to 19:00 IST).'), evaluate: (f) => f.now.getUTCHours() >= 3 && f.now.getUTCHours() < 13 }, // ~09:00–19:00 IST
  { type: 'weekend', contract: none('It is Saturday or Sunday (UTC).'), evaluate: (f) => f.now.getUTCDay() === 0 || f.now.getUTCDay() === 6 },
  { type: 'approvalReceived', contract: none('The approval asked for was given.'), evaluate: (f) => f.flags?.approvalReceived ?? false },
];

@Injectable()
export class ConditionRegistry {
  private readonly conditions = new Map<string, WorkflowCondition>();

  constructor() {
    for (const c of BUILTIN_CONDITIONS) this.register(c);
  }

  register(condition: WorkflowCondition): void {
    this.conditions.set(condition.type, condition);
  }

  has(type: string): boolean {
    return this.conditions.has(type);
  }

  /** The contract a node using this condition is checked against. */
  contractOf(type: string): Contract | undefined {
    const condition = this.conditions.get(type);
    return condition ? (condition.contract ?? OPEN_CONTRACT) : undefined;
  }

  /** Registered conditions with their version and parameters. */
  describe(): { type: string; version: number; description: string; params: Contract['params']; strict: boolean }[] {
    return [...this.conditions.values()]
      .map((c) => {
        const k = c.contract ?? OPEN_CONTRACT;
        return { type: c.type, version: k.version, description: k.description, params: k.params, strict: k.strict };
      })
      .sort((a, b) => a.type.localeCompare(b.type));
  }

  /** Evaluate a spec; an unregistered condition is treated as false (fail-safe). */
  evaluate(spec: ConditionSpec, facts: ConditionFacts): boolean {
    const condition = this.conditions.get(spec.type);
    return condition ? condition.evaluate(facts, spec.params) : false;
  }
}
