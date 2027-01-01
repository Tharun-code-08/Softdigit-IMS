import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { COMPANY_ABOUT, COMPANY_FORMS, COMPANY_SETTING_KEYS, COMPANY_TEXT, contactOptions, contactProblems, contactStart, contactValue, settingsTabs, type HrContact } from './company-settings';
import { SETTING_ABOUT, SETTING_FORMS, settingChange, settingStart, type SettingForm } from './setting-forms';

const today = '2026-12-24';
const now = (value: unknown) => ({ value, from: null });
const formOf = (key: keyof typeof COMPANY_FORMS): SettingForm => {
  const form = COMPANY_FORMS[key];
  if (!form) throw new Error(`no window for ${key}`);
  return form;
};

describe('the settings of the company', () => {
  it('each have their words and a window; the contact person has one of its own', () => {
    expect(COMPANY_SETTING_KEYS.filter((key) => !SETTING_ABOUT[key])).toEqual([]);
    expect(COMPANY_SETTING_KEYS.filter((key) => !SETTING_FORMS[key])).toEqual(['HR_CONTACT']);
  });

  it('begin with the other choice where there are two, and with the one of now where there are three', () => {
    const startsWith = (key: keyof typeof COMPANY_FORMS, value: string) => settingStart(formOf(key), now(value), today).chosen;
    expect([startsWith('NEW_PHONE', 'FLAG'), startsWith('NEW_PHONE', 'ACCEPT'), startsWith('FORGOTTEN_CHECK_OUT', 'CLOSE'), startsWith('FACE_CHECK', 'MARK')]).toEqual(['ACCEPT', 'FLAG', 'LEAVE_OPEN', 'MARK']);
  });

  it('say what accepting a new phone means before it is chosen', () => {
    const form = formOf('NEW_PHONE');
    expect(form.kind === 'CHOICES' && form.choices.find(({ value }) => value === 'ACCEPT')?.body).toMatch(/nobody checks it\.$/);
  });

  it('take whole days from 1 to 31 for a correction', () => {
    const form = formOf('CORRECTION_DAYS');
    const typed = (days: string) => settingChange(form, now(7), { ...settingStart(form, now(7), today), numbers: { days }, reason: 'Longer' }, today);
    expect(settingStart(form, now(7), today).numbers).toEqual({ days: '7' });
    expect(typed(' 14 ')).toEqual({ change: { value: 14, from: today }, wrong: {} });
    for (const days of ['', '0', '32', '7.5', '-1']) expect(typed(days).wrong, days).toEqual({ numbers: 'Enter a whole number from 1 to 31.' });
  });
});

describe('the contact person', () => {
  const contacts: HrContact[] = [{ userId: 'u1', name: 'Asha Rao', role: 'OWNER' }, { userId: 'u3', name: 'Ravi', role: 'HR' }];

  it('is one of the Owners and HR, or nobody', () => {
    expect(contactOptions(contacts).map(({ label }) => label)).toEqual(['Nobody named: the Owner', 'Asha Rao, Owner', 'Ravi, works for HR']);
    expect([contactValue({ chosen: 'u3' }), contactValue(contactStart(now(null)))]).toEqual(['u3', null]);
  });

  it('is another one than before, with a reason', () => {
    expect(contactProblems(now('u3'), contactStart(now('u3')))).toEqual({ chosen: 'Choose somebody else.', reason: 'Write why.' });
    expect(contactProblems(now(null), { chosen: 'u3', reason: 'New in HR' })).toEqual({});
    expect(contactProblems(now(null), { chosen: 'owner', reason: 'x' })).toEqual({ chosen: 'Choose somebody else.' });
  });
});

it('the settings of leave stand beside them only where there is leave', () => {
  expect(settingsTabs(['NEW_PHONE']).map(({ label }) => label)).toEqual(['Company', 'Departments']);
  expect(settingsTabs(['NEW_PHONE', 'LEAVE_FROM']).map(({ value }) => value)).toEqual(['company', 'departments', 'leave']);
});

it('has the words of the website', () => {
  const website = ['settings-text.ts', 'SettingDialogs.tsx', 'CompanyPage.tsx', 'SettingsSwitch.tsx'].map((file) => readFileSync(path.resolve(__dirname, '../../../../web/src/features/hr/settings', file), 'utf8')).join('\n');
  const windows = Object.values(COMPANY_FORMS).flatMap((form) => (form?.kind === 'CHOICES' ? [form.label, form.fromHint, ...form.choices.flatMap(({ title, body }) => [title, ...body.split(/(?<=\.) (?=Whoever)/)])] : []));
  const said = [...Object.values(COMPANY_ABOUT).flatMap(({ about, button }) => [about, button]), ...Object.values(COMPANY_TEXT), ...windows];
  expect(said.filter((words) => !website.includes(words))).toEqual([]);
});
