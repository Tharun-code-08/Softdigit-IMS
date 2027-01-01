import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { WAYS } from './check-in-text';
import { DOCUMENT_KINDS } from './document-text';
import { DUE_KINDS } from './due-text';
import { EMPLOYMENT_TYPES, RELATIVES } from './employee-status';
import { actionText, fieldText } from './history-text';
import { LEAVING_KINDS, LEGAL_GROUPS } from './job-text';
import { CREDITS, JOINING, LEAVE_KINDS } from './leave-text';
import { HOW as HOW_BACK } from './owed-text';
import { PART_CALCS, PART_KINDS, WAGE_GROUPS } from './pay-part-text';
import { PLACE_KINDS } from './pay-setup-text';
import { HOW as HOW_PAID } from './payment-text';
import { ESI_WORDS, PF_WORDS } from './salary-text';
import { DAYS_CHOICES, DECIDES_CHOICES, FACE_CHOICES, FORGOTTEN_CHOICES, NEW_PHONE_CHOICES, NOT_ENOUGH_CHOICES, ONE_DAY_CHOICES, SETTINGS } from './settings-text';
import { STATES } from './state-names';

/** The website's files are read as text: they use its own `@/` names, which lead elsewhere here. */
const website = (file: string) => readFileSync(path.resolve(__dirname, '../../../../web/src', file), 'utf8');
const historyOfWebsite = website('features/hr/history/history-text.ts');

/** The names and the words of one table there. */
function table(name: string): [string, string][] {
  const [, body] = new RegExp(`const ${name}: Record<string, string> = \\{([\\s\\S]*?)\\n\\};`).exec(historyOfWebsite.replace(/\r/g, '')) ?? [];
  return [...(body ?? '').matchAll(/(\w+): '([^']*)'/g)].map(([, key, words]) => [key, words]);
}

describe('the change history has the words of the website', () => {
  it('for everything that can happen', () => {
    const actions = table('ACTIONS');
    expect(actions.length).toBeGreaterThan(100);
    expect(actions.map(([action]) => [action, actionText(action)])).toEqual(actions);
  });

  it('for everything that can change', () => {
    const fields = table('FIELDS');
    expect(fields.length).toBeGreaterThan(100);
    expect(fields.map(([field]) => [field, fieldText(field)])).toEqual(fields);
  });

  const labels = (list: readonly { label: string }[]) => list.map(({ label }) => label);
  const titles = (list: readonly { title: string }[]) => list.map(({ title }) => title);
  it.each<[string, string[]]>([
    ['features/hr/employees/check-in-text.ts', titles(Object.values(WAYS))],
    ['features/hr/documents/document-text.ts', labels(DOCUMENT_KINDS)],
    ['features/hr/dues/due-text.ts', Object.values(DUE_KINDS)],
    ['features/hr/employees/employee-status.ts', [...labels(EMPLOYMENT_TYPES), ...labels(RELATIVES)]],
    ['features/hr/job/job-text.ts', [...labels(LEAVING_KINDS), ...labels(LEGAL_GROUPS)]],
    ['features/hr/leave/leave-text.ts', [...labels(CREDITS), ...labels(JOINING), ...labels(LEAVE_KINDS)]],
    ['features/hr/payroll/owed/owed-text.ts', Object.values(HOW_BACK)],
    ['features/hr/payroll/pay-part-text.ts', [...labels(PART_KINDS), ...Object.values(WAGE_GROUPS), ...Object.values(PART_CALCS)]],
    ['features/hr/payroll/setup/setup-text.ts', titles(PLACE_KINDS)],
    ['features/hr/payroll/payments/payment-text.ts', Object.values(HOW_PAID)],
    ['features/hr/salary/salary-text.ts', [...Object.values(PF_WORDS), ...Object.values(ESI_WORDS)]],
    ['features/hr/settings/settings-text.ts', titles([...Object.values(SETTINGS), ...NEW_PHONE_CHOICES, ...FORGOTTEN_CHOICES, ...FACE_CHOICES, ...NOT_ENOUGH_CHOICES, ...DECIDES_CHOICES, ...DAYS_CHOICES, ...ONE_DAY_CHOICES])],
    ['lib/gst-states.ts', Object.values(STATES)],
  ])('for the values from %s', (file, words) => {
    const text = website(file);
    expect(words.filter((word) => !text.includes(`'${word}'`))).toEqual([]);
  });
});
