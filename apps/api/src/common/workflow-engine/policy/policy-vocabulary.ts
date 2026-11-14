/**
 * What an administered policy may say (#170): the facts each scope's evaluation
 * really supplies, the comparators the evaluator implements, and the action
 * fields the pipeline really applies. Anything else would be stored and then
 * silently do nothing, so the admin API refuses it with 422.
 *
 * The `dunning` scope is evaluated by CustomerDispatchService. `purchaseOrder`
 * is available for server-side simulation and approval orchestration consumers.
 */
import type { Comparator } from './policy-types';

type FactType =
  | { readonly type: 'number'; readonly description: string }
  | { readonly type: 'enum'; readonly values: readonly string[]; readonly description: string };

export const POLICY_COMPARATORS: readonly Comparator[] = ['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'in'];

export const POLICY_FACTS = {
  dunning: {
    amount: { type: 'number', description: 'Invoice balance due' },
    daysOverdue: { type: 'number', description: 'Days past the due date (negative before it)' },
    stepIndex: { type: 'number', description: 'Position in the dunning ladder, from 0' },
    reliability: { type: 'number', description: "Customer's engagement score, 0 to 100" },
    tone: {
      type: 'enum',
      values: ['friendly', 'reminder', 'firm', 'final', 'escalation'],
      description: 'Tone of this ladder step',
    },
    audience: { type: 'enum', values: ['customer', 'staff'], description: 'Who this step is sent to' },
  },
  purchaseOrder: {
    amount: { type: 'number', description: 'Purchase order total' },
    riskScore: { type: 'number', description: 'Server calculated purchase risk score, 0 to 100' },
    supplierTier: { type: 'enum', values: ['PREFERRED', 'STANDARD', 'RESTRICTED'], description: 'Supplier risk tier' },
    category: { type: 'enum', values: ['STOCK', 'SERVICE', 'CAPEX'], description: 'Purchase category' },
  },
} as const satisfies Record<string, Record<string, FactType>>;

export type PolicyScope = keyof typeof POLICY_FACTS;
export const POLICY_SCOPES = Object.keys(POLICY_FACTS) as PolicyScope[];

/** Action fields PolicyStage applies; `escalateAfterHours` is declared in the types but never read. */
export const POLICY_ACTIONS = {
  suppress: { type: 'boolean', description: 'Do not send at all (for example a compliance hold)' },
  channel: { type: 'enum', values: ['WHATSAPP', 'EMAIL', 'IN_APP'], description: 'Force this channel' },
  maxPerDay: { type: 'integer', description: 'Cap sends per recipient per day (0 or more)' },
  priority: { type: 'enum', values: ['LOW', 'NORMAL', 'HIGH', 'CRITICAL'], description: 'Send priority' },
  requiresApproval: { type: 'boolean', description: 'Require approval before a purchase order can be confirmed' },
  approvalCount: { type: 'integer', description: 'Number of distinct approvals required' },
  approvalRole: { type: 'enum', values: ['PURCHASE_MANAGER', 'ADMIN', 'OWNER'], description: 'Role eligible to approve' },
} as const;

export const MAX_POLICY_DEPTH = 10;
export const MAX_POLICY_BRANCHES = 50;
export const MAX_POLICY_IN_VALUES = 500;

export interface PolicyIssue {
  readonly path: string;
  readonly code: string;
  readonly message: string;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Every problem with a condition tree, against `scope`'s facts. Empty when valid. */
export function conditionIssues(scope: PolicyScope, condition: unknown, path = 'condition', depth = 0): PolicyIssue[] {
  if (depth > MAX_POLICY_DEPTH) return [{ path, code: 'TOO_DEEP', message: `Nested more than ${MAX_POLICY_DEPTH} levels` }];
  if (!isObject(condition)) return [{ path, code: 'NOT_A_CONDITION', message: 'Must be an object' }];
  const keys = Object.keys(condition);

  for (const group of ['all', 'any'] as const) {
    if (group in condition) {
      if (keys.length !== 1) return [{ path, code: 'MIXED_NODE', message: `"${group}" must be the only key` }];
      const list = condition[group];
      if (!Array.isArray(list) || list.length === 0) {
        return [{ path: `${path}.${group}`, code: 'EMPTY_GROUP', message: 'Must be a non-empty array' }];
      }
      if (list.length > MAX_POLICY_BRANCHES) {
        return [{ path: `${path}.${group}`, code: 'TOO_MANY', message: `At most ${MAX_POLICY_BRANCHES} conditions` }];
      }
      return list.flatMap((child, i) => conditionIssues(scope, child, `${path}.${group}[${i}]`, depth + 1));
    }
  }
  if ('not' in condition) {
    if (keys.length !== 1) return [{ path, code: 'MIXED_NODE', message: '"not" must be the only key' }];
    return conditionIssues(scope, condition.not, `${path}.not`, depth + 1);
  }

  // A predicate: exactly fact, op, value.
  const extra = keys.filter((k) => !['fact', 'op', 'value'].includes(k));
  if (extra.length > 0) return [{ path, code: 'UNKNOWN_KEY', message: `Unknown key(s): ${extra.join(', ')}` }];
  const issues: PolicyIssue[] = [];
  const facts: Record<string, FactType> = POLICY_FACTS[scope];
  const fact = typeof condition.fact === 'string' ? facts[condition.fact] : undefined;
  if (!fact) {
    issues.push({
      path: `${path}.fact`,
      code: 'UNKNOWN_FACT',
      message: `Unknown fact "${String(condition.fact)}" for ${scope}; use one of ${Object.keys(facts).join(', ')}`,
    });
  }
  const op = condition.op as Comparator;
  if (!POLICY_COMPARATORS.includes(op)) {
    issues.push({ path: `${path}.op`, code: 'UNKNOWN_COMPARATOR', message: `Use one of ${POLICY_COMPARATORS.join(', ')}` });
  }
  if (!fact || issues.length > 0) return issues;

  const valueIssue = (value: unknown, at: string): PolicyIssue | null => {
    if (fact.type === 'number') {
      return typeof value === 'number' && Number.isFinite(value) ? null : { path: at, code: 'BAD_VALUE', message: 'Must be a number' };
    }
    return typeof value === 'string' && fact.values.includes(value)
      ? null
      : { path: at, code: 'BAD_VALUE', message: `Must be one of ${fact.values.join(', ')}` };
  };
  if (op === 'in') {
    if (!Array.isArray(condition.value) || condition.value.length === 0) {
      return [{ path: `${path}.value`, code: 'BAD_VALUE', message: '"in" needs a non-empty array' }];
    }
    if (condition.value.length > MAX_POLICY_IN_VALUES) {
      return [{ path: `${path}.value`, code: 'TOO_MANY', message: `At most ${MAX_POLICY_IN_VALUES} values` }];
    }
    return condition.value.map((v, i) => valueIssue(v, `${path}.value[${i}]`)).filter((x): x is PolicyIssue => x !== null);
  }
  if (fact.type === 'enum' && !['eq', 'ne'].includes(op)) {
    return [{ path: `${path}.op`, code: 'BAD_COMPARATOR', message: `"${op}" does not apply to ${String(condition.fact)}; use eq, ne or in` }];
  }
  const issue = valueIssue(condition.value, `${path}.value`);
  return issue ? [issue] : [];
}

/** Every problem with an action. Empty when valid. */
export function actionIssues(action: unknown, path = 'action'): PolicyIssue[] {
  if (!isObject(action)) return [{ path, code: 'NOT_AN_ACTION', message: 'Must be an object' }];
  const keys = Object.keys(action);
  if (keys.length === 0) {
    return [{ path, code: 'EMPTY_ACTION', message: `Set at least one of ${Object.keys(POLICY_ACTIONS).join(', ')}` }];
  }
  const issues: PolicyIssue[] = [];
  for (const key of keys) {
    const spec = (POLICY_ACTIONS as Record<string, (typeof POLICY_ACTIONS)[keyof typeof POLICY_ACTIONS]>)[key];
    const value = action[key];
    const at = `${path}.${key}`;
    if (!spec) {
      issues.push({ path: at, code: 'UNKNOWN_ACTION', message: `Not applied by the engine; use ${Object.keys(POLICY_ACTIONS).join(', ')}` });
    } else if (spec.type === 'boolean' && typeof value !== 'boolean') {
      issues.push({ path: at, code: 'BAD_VALUE', message: 'Must be true or false' });
    } else if (spec.type === 'integer' && !(Number.isInteger(value) && (value as number) >= 0)) {
      issues.push({ path: at, code: 'BAD_VALUE', message: 'Must be a whole number, 0 or more' });
    } else if (spec.type === 'enum' && !(spec.values as readonly unknown[]).includes(value)) {
      issues.push({ path: at, code: 'BAD_VALUE', message: `Must be one of ${spec.values.join(', ')}` });
    }
  }
  return issues;
}

export function isPolicyScope(value: unknown): value is PolicyScope {
  return typeof value === 'string' && (POLICY_SCOPES as string[]).includes(value);
}

/** The vocabulary as data, for an admin UI to build its editor from. */
export function policyVocabulary() {
  return {
    scopes: POLICY_SCOPES.map((scope) => ({
      scope,
      facts: Object.entries(POLICY_FACTS[scope]).map(([name, spec]) => ({ name, ...spec })),
    })),
    comparators: POLICY_COMPARATORS,
    groups: ['all', 'any', 'not'],
    actions: Object.entries(POLICY_ACTIONS).map(([name, spec]) => ({ name, ...spec })),
    limits: { depth: MAX_POLICY_DEPTH, branches: MAX_POLICY_BRANCHES, inValues: MAX_POLICY_IN_VALUES },
  };
}
