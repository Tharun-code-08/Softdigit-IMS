import type { CrmSetup } from '../setup/crm-setup.schema';
import type { Condition, Step } from './automation.schema';

/**
 * A run remembers its place in the tree of steps as a path, such as "2.then.0": the third step is a choice, and the
 * run is at the first step of its "then".
 */
export function stepAt(steps: Step[], path: string): Step | null {
  const parts = path.split('.');
  let list = steps;
  let step: Step | undefined;
  for (let i = 0; i < parts.length; i += 2) {
    step = list[Number(parts[i])];
    if (!step) return null;
    if (i + 1 < parts.length) {
      if (step.kind !== 'if') return null;
      list = parts[i + 1] === 'then' ? step.then : step.otherwise;
    }
  }
  return step ?? null;
}

/** The place after this one, in the same list. */
export function after(path: string): string {
  const parts = path.split('.');
  parts[parts.length - 1] = String(Number(parts[parts.length - 1]) + 1);
  return parts.join('.');
}

/** The step at this path, or the next one once a choice is used up. Null when there is nothing left. */
export function settle(steps: Step[], path: string): string | null {
  let at = path;
  while (!stepAt(steps, at)) {
    const parts = at.split('.');
    if (parts.length === 1) return null;
    at = after(parts.slice(0, -2).join('.'));
  }
  return at;
}

/** What a condition can read of a lead. */
export type Facts = {
  source: string;
  status: string;
  temperature: string;
  city: string;
  product_group: string;
  budget: number | null;
  owner: string;
  label: string[];
  replied: boolean;
};

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function holds(condition: Condition, facts: Facts): boolean {
  const { field, is, value } = condition;
  if (field === 'replied') {
    const yes = is === 'filled' || (is === 'equals' && same(value, 'yes')) || (is === 'not' && same(value, 'no'));
    return facts.replied === yes;
  }
  const found = facts[field];
  const list = Array.isArray(found) ? found : found === null || found === '' ? [] : [String(found)];
  if (is === 'empty') return list.length === 0;
  if (is === 'filled') return list.length > 0;
  if (is === 'at_least') return typeof found === 'number' && Number.isFinite(Number(value)) && found >= Number(value);
  const match = list.some((one) => same(one, value));
  return is === 'equals' ? match : !match;
}

const FIELD_NAME: Readonly<Record<Condition['field'], string>> = { source: 'Source', status: 'Status', temperature: 'Temperature', city: 'City', product_group: 'Product group', budget: 'Budget', owner: 'Owner', label: 'Label', replied: 'They answered' };
const IS_NAME = { equals: 'is', not: 'is not', at_least: 'is at least', empty: 'is empty', filled: 'is filled' } as const;

const TEMPERATURE: Readonly<Record<string, string>> = { HOT: 'Hot', WARM: 'Warm', COLD: 'Cold' };

/** The value as people know it: a name instead of a key or an id, a budget as money. */
function valueInWords({ field, value }: Condition, setup: Pick<CrmSetup, 'sources' | 'statuses'>, person: (id: string) => string): string {
  if (field === 'owner') return person(value);
  if (field === 'source') return setup.sources.find((one) => one.key === value)?.name ?? value;
  if (field === 'status') return setup.statuses.find((one) => one.key === value)?.name ?? value;
  if (field === 'temperature') return TEMPERATURE[value] ?? value;
  if (field === 'budget' && Number.isFinite(Number(value))) return `₹${Number(value).toLocaleString('en-IN')}`;
  return value;
}

export const inWords = (one: Condition, setup: Pick<CrmSetup, 'sources' | 'statuses'>, person: (id: string) => string) => `${FIELD_NAME[one.field]} ${IS_NAME[one.is]}${one.value ? ` ${valueInWords(one, setup, person)}` : ''}`;

/** The note of a step as this person may read it: which way a choice about the budget went tells what the budget is. */
export const shownNote = (step: { what: string; note: string | null }, hidden: ReadonlySet<string>): string | null =>
  step.what === 'if' && hidden.has('budget') && step.note?.includes(`${FIELD_NAME.budget} is`) ? 'A choice was made' : step.note;
