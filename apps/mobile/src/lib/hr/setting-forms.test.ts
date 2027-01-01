import { describe, expect, it } from 'vitest';
import type { HrRequest } from './answer-request';
import { hrKeys } from './hr-keys';
import {
  closedNote, closeFirstMonths, LEAVE_SETTING_KEYS, leaveFirstDays, mayChangeSetting, SETTING_ABOUT, SETTING_CHANGES, SETTING_FORMS, settingChange, settingStart, setSettingRequest, sinceText, takeBackSettingRequest, takeBackSettingText, valueField, type SettingValues,
} from './setting-forms';
import type { HrSettingKey } from './settings-text';

const TODAY = '2027-01-05';
const formOf = (key: HrSettingKey) => {
  const form = SETTING_FORMS[key];
  if (!form) throw new Error(key);
  return form;
};
/** What a window sends, and what it says instead. */
function typed(key: HrSettingKey, value: unknown, patch: Partial<SettingValues> = {}) {
  const form = formOf(key);
  return settingChange(form, { value, from: null }, { ...settingStart(form, { value }, TODAY), reason: 'So it is better', ...patch }, TODAY);
}

it('every setting of leave, and the first month, has its words and its window', () => {
  for (const key of [...LEAVE_SETTING_KEYS, 'CLOSE_FROM'] as const) expect([SETTING_ABOUT[key], SETTING_FORMS[key]], key).not.toContain(undefined);
});

describe('one of a few', () => {
  it('opens with the other one where there are two, and with the one of now where there are more', () => {
    expect(settingStart(formOf('NOT_ENOUGH_LEAVE'), { value: 'UNPAID' }, TODAY).chosen).toBe('REFUSE');
    expect(settingStart(formOf('NOT_ENOUGH_LEAVE'), { value: 'REFUSE' }, TODAY).chosen).toBe('UNPAID');
    expect(settingStart(formOf('DECIDES_LEAVE'), { value: 'HR_ONLY' }, TODAY)).toEqual({ chosen: 'HR_ONLY', numbers: {}, from: TODAY, reason: '' });
  });

  it('counts from the day that is chosen, with a reason', () => {
    expect(typed('DECIDES_LEAVE', 'MANAGER', { chosen: 'HR_ONLY', from: '2027-02-01' })).toEqual({ change: { value: 'HR_ONLY', from: '2027-02-01' }, wrong: {} });
    expect(typed('DECIDES_LEAVE', 'MANAGER', { from: '', reason: ' ' }).wrong).toEqual({ from: 'Choose a day.', reason: 'Write why.' });
  });
});

describe('a value that is the one of now', () => {
  const limits = { longestMinutes: 120, perMonth: 2 };
  it('changes nothing from today on, so the window says so', () => {
    expect(typed('DECIDES_LEAVE', 'MANAGER').wrong).toEqual({ chosen: 'Choose another one, or a later day.' });
    expect(typed('FACE_CHECK', 'OFF', { reason: '' }).wrong).toEqual({ chosen: 'Choose another one, or a later day.', reason: 'Write why.' });
    expect(typed('NOT_ENOUGH_LEAVE', 'UNPAID', { chosen: 'UNPAID' }).wrong).toEqual({ chosen: 'Choose another one, or a later day.' });
    expect(typed('PERMISSION_LIMITS', limits).wrong).toEqual({ numbers: 'Change a number, or choose a later day.' });
    // By the number, however it is typed and in whatever order the server sends them.
    expect(typed('PERMISSION_LIMITS', { perMonth: 2, longestMinutes: 120 }, { numbers: { longest: ' 120 ', perMonth: '02' } }).wrong).toEqual({ numbers: 'Change a number, or choose a later day.' });
  });

  it('is a change for a later day, or with another reason on the day it started', () => {
    expect([typed('DECIDES_LEAVE', 'MANAGER', { from: '2027-02-01' }).wrong, typed('PERMISSION_LIMITS', limits, { from: '2027-02-01' }).wrong]).toEqual([{}, {}]);
    const form = formOf('DECIDES_LEAVE');
    expect(settingChange(form, { value: 'MANAGER', from: TODAY }, { ...settingStart(form, { value: 'MANAGER' }, TODAY), reason: 'Said better' }, TODAY).wrong).toEqual({});
  });
});

describe('what much hangs on', () => {
  it('has to be another one, and counts from today', () => {
    expect(typed('LEAVE_YEAR_START', 1, { chosen: '4', from: '2027-02-01' })).toEqual({ change: { value: 4, from: TODAY }, wrong: {} });
    expect(typed('LEAVE_FROM', null, { chosen: '2027-01-01' })).toEqual({ change: { value: '2027-01-01', from: TODAY }, wrong: {} });
    expect([typed('LEAVE_FROM', null).wrong, typed('LEAVE_YEAR_START', 1).wrong]).toEqual([{ chosen: 'Choose one.' }, { chosen: 'Choose another one.' }]);
  });

  it('is the first of a month, from last month to one year ahead', () => {
    const days = leaveFirstDays(TODAY);
    expect([days[0], days[days.length - 1]]).toEqual([{ value: '2026-12-01', label: '1 Dec 2026' }, { value: '2028-01-01', label: '1 Jan 2028' }]);
    expect(closeFirstMonths(TODAY)[1]).toEqual({ value: '2027-01-01', label: 'January 2027' });
  });
});

describe('numbers', () => {
  const limits = { longestMinutes: 120, perMonth: 2 };
  const unanswered = { remind: 1, toHr: 2, tellOwner: 4 };
  it('start with those of now, and stand under one name for the server', () => {
    expect(settingStart(formOf('PERMISSION_LIMITS'), { value: limits }, TODAY).numbers).toEqual({ longest: '120', perMonth: '2' });
    expect(settingStart(formOf('UNANSWERED'), { value: unanswered }, TODAY).numbers).toEqual({ remind: '1', toHr: '2', tellOwner: '4' });
    expect([valueField(formOf('UNANSWERED')), valueField(formOf('LEAVE_FROM')), valueField(formOf('DECIDES_LEAVE'))]).toEqual(['numbers', 'chosen', 'chosen']);
  });

  it('stay within their limits', () => {
    expect(typed('PERMISSION_LIMITS', limits, { numbers: { longest: ' 90 ', perMonth: '3' } })).toEqual({ change: { value: { longestMinutes: 90, perMonth: 3 }, from: TODAY }, wrong: {} });
    for (const numbers of [{ longest: '14', perMonth: '2' }, { longest: '241', perMonth: '2' }, { longest: '90', perMonth: '0' }, { longest: '90.5', perMonth: '2' }, { longest: '', perMonth: '' }]) {
      expect(typed('PERMISSION_LIMITS', limits, { numbers }).wrong, JSON.stringify(numbers)).toEqual({ numbers: 'Enter 15 to 240 minutes, and 1 to 31 a month.' });
    }
  });

  it('of an unanswered request each is larger than the one before', () => {
    expect(typed('UNANSWERED', unanswered, { numbers: { remind: '2', toHr: '3', tellOwner: '30' } }).change.value).toEqual({ remind: 2, toHr: 3, tellOwner: 30 });
    for (const numbers of [{ remind: '2', toHr: '2', tellOwner: '4' }, { remind: '0', toHr: '2', tellOwner: '4' }, { remind: '1', toHr: '2', tellOwner: '31' }]) {
      expect(typed('UNANSWERED', unanswered, { numbers }).wrong, JSON.stringify(numbers)).toEqual({ numbers: 'Enter whole days from 1 to 30, each number larger than the one before.' });
    }
  });
});

describe('what goes over the line', () => {
  const sent = ({ method, path, body, params }: HrRequest) => [`${method ?? 'POST'} ${path}`, body ?? null, params ?? null];
  it('has the version that was on screen, also 0 for a setting that nobody has changed', () => {
    expect(sent(setSettingRequest({ key: 'LEAVE_FROM', version: 0 }, { value: '2027-01-01', from: TODAY }, 'We start'))).toEqual(['POST /hr-settings/LEAVE_FROM', { value: '2027-01-01', from: TODAY, reason: 'We start', version: 0 }, null]);
    expect(sent(takeBackSettingRequest({ key: 'DECIDES_LEAVE', version: 0 }, 'l1'))).toEqual(['DELETE /hr-settings/DECIDES_LEAVE/l1', null, { version: 0 }]);
  });

  it('whether leave has a first day is asked again after it', () => {
    expect(SETTING_CHANGES).toContainEqual(hrKeys.available('leave'));
  });
});

it('says since when it holds, what comes, and who may change it', () => {
  expect([sinceText({ from: '2027-01-01', by: 'Meena' }), sinceText({ from: null, by: null })]).toEqual(['Since 1 Jan 2027, set by Meena', 'Nobody has changed this yet.']);
  expect(takeBackSettingText({ from: '2027-02-01', text: 'Only HR' })).toBe('From 1 Feb 2027 it was to be: Only HR. Without this change it stays as it is before that day.');
  expect(closedNote('CLOSE_FROM')).not.toBe(closedNote('LEAVE_FROM'));
  const may = (whoMayChange: 'HR' | 'OWNER' | 'NOBODY', isOwner = false, changePeople = true) => mayChangeSetting({ whoMayChange }, { changePeople, isOwner });
  expect([may('HR'), may('OWNER'), may('OWNER', true), may('NOBODY', true), may('HR', false, false)]).toEqual([true, false, true, false, false]);
});
