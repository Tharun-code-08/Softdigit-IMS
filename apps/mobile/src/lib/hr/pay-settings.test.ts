import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PAY_ABOUT, PAY_FORMS, paySettingKeys } from './pay-settings';
import { mayChangeSetting, SETTING_ABOUT, SETTING_FORMS, settingChange, settingStart, valueField, type SettingValues } from './setting-forms';
import { SETTINGS, type HrSettingKey } from './settings-text';
import type { HrSettingLine } from './settings-types';

const TODAY = '2027-02-12';
type Key = keyof typeof PAY_FORMS;
const KEYS = Object.keys(PAY_FORMS) as Key[];
const start = (key: Key, value: unknown) => settingStart(PAY_FORMS[key], { value }, TODAY);
/** What a window sends, and what it says instead. */
const typed = (key: Key, value: unknown, patch: Partial<SettingValues> = {}) => settingChange(PAY_FORMS[key], { value, from: null }, { ...start(key, value), reason: 'So it is better', ...patch }, TODAY);
const line = (value: unknown): HrSettingLine => ({ id: null, value, text: '', from: null, by: null, reason: null });

it('the settings of payroll have the words of the website', () => {
  const website = ['settings/settings-text.ts', 'settings/SettingDialogs.tsx', 'payroll/setup/setup-text.ts'].map((file) => readFileSync(path.resolve(__dirname, '../../../../web/src/features/hr', file), 'utf8')).join('\n');
  const said = KEYS.flatMap((key) => {
    const choices: readonly { title: string; body: string }[] = PAY_FORMS[key].choices;
    // The days stand there without "The".
    const words = key === 'PAY_DAY' ? choices.map(({ title }) => `'${title.replace('The ', '')}'`) : choices.flatMap(({ title, body }) => [title, body]);
    return [PAY_ABOUT[key].about, PAY_ABOUT[key].button, `="${PAY_FORMS[key].label}"`, ...words];
  });
  const notes = [PAY_FORMS.PAY_DAY.hint, PAY_FORMS.DAYS_FROM.note('ATTENDANCE'), PAY_FORMS.PAYROLL_APPROVAL.note('HR', 'OWNER_ALL'), 'label="From the salary of"', 'Choose another one.', 'Choose a day.', 'Choose a month.'];
  expect([...said, ...notes].filter((words) => !words || !website.includes(words))).toEqual([]);
  for (const key of KEYS) expect([SETTINGS[key].title, SETTING_ABOUT[key], SETTING_FORMS[key]], key).not.toContain(undefined);
});

describe('what counts for the salary of whole months', () => {
  it('starts with this month, and before the first choice with the first one of the new payroll', () => {
    expect(start('DAYS_FROM', null)).toEqual({ chosen: 'TYPED', numbers: {}, from: '2026-10-01', reason: '' });
    expect([start('DAYS_FROM', 'TYPED').chosen, start('DAYS_FROM', 'TYPED').from, start('DAYS_FROM', 'ATTENDANCE').chosen]).toEqual(['ATTENDANCE', '2027-02-01', 'TYPED']);
  });

  it('opens with the other one of two, and with the pay day of now', () => {
    expect([start('ONE_DAY_PAY', 'MONTH_DAYS').chosen, start('ONE_DAY_PAY', 'WORKING_DAYS').chosen, start('CUT_LATE', false).chosen, start('CUT_LATE', true).chosen, start('PAY_DAY', 5).chosen]).toEqual(['WORKING_DAYS', 'MONTH_DAYS', 'true', 'false', '5']);
  });

  it('sends the first of the month, a number for the pay day and a yes or no for the minutes', () => {
    expect(typed('PAY_DAY', 5, { chosen: '4', from: '2027-03-01' })).toEqual({ change: { value: 4, from: '2027-03-01' }, wrong: {} });
    expect([typed('CUT_LATE', false).change, typed('CUT_LATE', true).change]).toEqual([{ value: true, from: '2027-02-01' }, { value: false, from: '2027-02-01' }]);
    expect(typed('DAYS_FROM', null).change).toEqual({ value: 'TYPED', from: '2026-10-01' });
    expect(typed('PAY_DAY', null, { from: '', reason: ' ' }).wrong).toEqual({ chosen: 'Choose a day.', from: 'Choose a month.', reason: 'Write why.' });
  });

  it('says what days from attendance need', () => {
    expect([PAY_FORMS.DAYS_FROM.note('ATTENDANCE')?.includes('the 4th or the 5th'), PAY_FORMS.DAYS_FROM.note('TYPED')]).toEqual([true, null]);
  });
});

describe('who approves payroll', () => {
  it('counts from today, and has to be somebody else than now', () => {
    expect(typed('PAYROLL_APPROVAL', 'OWNER', { chosen: 'OWNER_ALL', from: '2027-05-01' })).toEqual({ change: { value: 'OWNER_ALL', from: TODAY }, wrong: {} });
    expect(typed('PAYROLL_APPROVAL', 'OWNER').wrong).toEqual({ chosen: 'Choose another one.' });
    expect(valueField(PAY_FORMS.PAYROLL_APPROVAL)).toBe('chosen');
  });

  it('says what becomes of what waits already', () => {
    const { note } = PAY_FORMS.PAYROLL_APPROVAL;
    expect([note('HR', 'OWNER_ALL'), note('OWNER_ALL', 'OWNER_ALL'), note('OWNER_ALL', 'HR')]).toEqual(['What waits already goes on waiting for you.', null, null]);
  });

  it('is for the Owner alone, and the others for whoever changes pay', () => {
    const may = (whoMayChange: 'HR' | 'OWNER', isOwner: boolean) => mayChangeSetting({ whoMayChange }, { changePeople: true, isOwner });
    expect([may('OWNER', false), may('OWNER', true), may('HR', false)]).toEqual([false, true, true]);
  });
});

it('what days from attendance alone make use of shows only with them, also when they come later', () => {
  const settings = (now: unknown, coming: unknown[] = []) => [{ key: 'DAYS_FROM' as HrSettingKey, now: line(now), coming: coming.map(line) }];
  expect(paySettingKeys(settings('TYPED'))).toEqual(['PAY_DAY', 'DAYS_FROM', 'PAYROLL_APPROVAL']);
  expect([settings('ATTENDANCE'), settings(null, ['ATTENDANCE'])].map(paySettingKeys)).toEqual(Array(2).fill(['PAY_DAY', 'DAYS_FROM', 'ONE_DAY_PAY', 'CUT_LATE', 'PAYROLL_APPROVAL']));
  expect(paySettingKeys([])).not.toContain('CUT_LATE');
});
