import { BadRequestException } from '@nestjs/common';
import type { CrmSetup } from './crm-setup.schema';

export const CHECKED = ['lead', 'deal', 'person', 'company'] as const;
export type Checked = (typeof CHECKED)[number];
type Kind = 'number' | 'other';

/** What of a record can be checked besides the shop's own fields. */
export const BUILTIN_CHECKS: Record<Checked, Record<string, { label: string; kind: Kind }>> = {
  lead: { budget: { label: 'Budget', kind: 'number' }, quantity: { label: 'Quantity', kind: 'other' }, product_group: { label: 'Product group', kind: 'other' }, needed_by: { label: 'Needed by', kind: 'other' } },
  deal: { value: { label: 'Worth', kind: 'number' }, discount: { label: 'Discount (%)', kind: 'number' }, expected_on: { label: 'Expected by', kind: 'other' } },
  person: { phone: { label: 'Phone', kind: 'other' }, email: { label: 'Email', kind: 'other' }, city: { label: 'City', kind: 'other' } },
  company: { gstin: { label: 'GSTIN', kind: 'other' }, city: { label: 'City', kind: 'other' } },
};

type Fields = Pick<CrmSetup, 'fields' | 'moreFields'>;
const isNumber = (type: string): boolean => type === 'number' || type === 'money';

/** The name of a checked field and whether it holds a number, or undefined when there is no such field. */
export function checkedField(setup: Fields, of: Checked, key: string): { label: string; kind: Kind } | undefined {
  const own = (of === 'lead' ? setup.fields.filter((one) => one.type !== 'calculated') : setup.moreFields[of]).find((one) => one.active && one.key === key);
  return own ? { label: own.label, kind: isNumber(own.type) ? 'number' : 'other' } : BUILTIN_CHECKS[of][key];
}

export function checkText(setup: Fields, check: CrmSetup['checks'][number]): string {
  const label = checkedField(setup, check.of, check.field)?.label ?? check.field;
  if (check.is === 'filled') return `${label} is needed`;
  return `${label} may be ${check.is === 'at_most' ? 'at most' : 'at least'} ${check.value}`;
}

const empty = (value: unknown): boolean => value === null || value === undefined || value === '';

/**
 * The shop's own rules for what may be saved. They hold for whoever saves through the website, the phone or an API key;
 * never for what comes in by itself or from a list, which nobody is there to correct. A field the person may not see is
 * left out: they could not put it right.
 */
export function assertChecks(setup: Fields & Pick<CrmSetup, 'checks'>, of: Checked, values: Record<string, unknown>, hidden: ReadonlySet<string> = new Set()): void {
  const broken = setup.checks.find((check) => {
    if (!check.active || check.of !== of || hidden.has(check.field) || !checkedField(setup, of, check.field)) return false;
    const value = values[check.field];
    if (check.is === 'filled') return empty(value);
    if (empty(value)) return false;
    return check.is === 'at_most' ? Number(value) > check.value! : Number(value) < check.value!;
  });
  if (broken) throw new BadRequestException({ code: 'CHECK', message: broken.message || checkText(setup, broken) });
}
