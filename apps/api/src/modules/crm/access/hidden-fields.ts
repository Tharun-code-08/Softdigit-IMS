import { ForbiddenException } from '@nestjs/common';
import type { RequestUser } from '../../../common/types/request-user';
import { inputsOf } from '../leads/calculated';
import type { CrmSetup } from '../setup/crm-setup.schema';

/**
 * The fields a person neither sees nor changes, by their role. The only place that decides it: every answer of the CRM
 * that carries a lead's values takes this set (`leadJson` will not build without it). Whoever may change the CRM setup
 * sees everything. Words a person or the AI typed freely (need, notes, comments) cannot be policed this way.
 */
export type Hidden = ReadonlySet<string>;

export function hiddenFor(setup: Pick<CrmSetup, 'hidden' | 'fields'>, user: RequestUser): Hidden {
  if (user.permissions.includes('crm_config:write')) return new Set();
  const hidden = new Set(setup.hidden.filter((one) => (one.roles as readonly string[]).includes(user.role)).map((one) => one.key));
  // A field worked out from a hidden one would give it away.
  for (const field of setup.fields) if (field.type === 'calculated' && inputsOf(field.formula).some((key) => hidden.has(key))) hidden.add(field.key);
  return hidden;
}

/** The answers without the ones the person may not see. */
export const shownAnswers = (answers: Record<string, unknown>, hidden: Hidden): Record<string, unknown> =>
  hidden.size === 0 ? answers : Object.fromEntries(Object.entries(answers).filter(([key]) => !hidden.has(key)));

/** The setup as this person's screens get it: a hidden field is not offered, and its name is not told. Nor are the automations: what they ask about the budget would tell it. */
export function shownSetup(setup: CrmSetup, hidden: Hidden): CrmSetup {
  if (hidden.size === 0) return setup;
  return { ...setup, fields: setup.fields.filter((one) => !hidden.has(one.key)), questions: setup.questions.filter((one) => !hidden.has(one.key)), automations: [], hidden: [], checks: setup.checks.filter((one) => one.of !== 'lead' || !hidden.has(one.field)) };
}

/** A history line's changed fields and their values, without the hidden ones. */
export function shownChanges<T>(data: T, hidden: Hidden): T {
  const { fields, changes } = (data ?? {}) as { fields?: unknown; changes?: unknown };
  if (hidden.size === 0 || typeof fields !== 'string') return data;
  return {
    ...data, fields: fields.split(', ').filter((key) => !hidden.has(key)).join(', '),
    ...(Array.isArray(changes) ? { changes: changes.filter((one: { field: string }) => !hidden.has(one.field)) } : {}),
  };
}

/** Nobody writes into a field they may not see. */
export function assertShown(hidden: Hidden, keys: string[]): void {
  if (keys.some((key) => hidden.has(key))) throw new ForbiddenException({ code: 'FIELD_HIDDEN', message: 'Your role cannot change one of these fields' });
}
