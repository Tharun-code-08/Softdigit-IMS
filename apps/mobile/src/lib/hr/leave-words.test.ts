import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { balanceNotes, daysProblems, lateText, openingHint, openingProblems } from './leave-balance';
import { MARK_TEXT } from './leave-calendar';
import { CHANGE_WORDS, SEE_FIRST, WRITE_WHY } from './leave-changes';
import { namesWrong, NEW_RULES, rulesOf } from './leave-form';
import { LEAVE_SHOWN } from './leave-filters';
import { RECORD_VERB, recordedName, recordProblems } from './leave-record';
import { leaveTabs } from './leave-tabs';
import { awayText, deciderText, lineText, OWN_LEAVE, PARTS, REASON_HELP, RECORD_AS, STATUS_WORD, stepText } from './leave-text';
import { leaveType } from './leave-type-fixtures';
import { FIXED, LATER_THAN_LAW, RULES_TEXT, TYPE_WORDS, typeActions } from './leave-type-text';
import type { Away, Decider, LeaveLine, LeaveStatus, LeaveStep } from './leave-types';
import { YEAR_WORDS } from './leave-year';
import { IMPORT_WORDS, saveQuestion } from './opening-import';
import { overChoices, PERMISSION_VERB, wrongTimes } from './permission-text';
import { closedNote, LEAVE_SETTING_KEYS, SETTING_ABOUT, SETTING_FORMS, sinceText } from './setting-forms';

/** The website's files are read as text: they use its own `@/` names, which lead elsewhere here. */
const website = (file: string) => readFileSync(path.resolve(__dirname, '../../../../web/src/features/hr', file), 'utf8').replace(/\r/g, '');

/** The names and the words of one table there. */
function table(file: string, name: string): [string, string][] {
  const [, body] = new RegExp(`const ${name}: Record<[^=]+> = \\{([\\s\\S]*?)\\};`).exec(website(file)) ?? [];
  const words = [...(body ?? '').matchAll(/(\w+): '([^']*)'/g)].map(([, key, text]): [string, string] => [key, text]);
  expect(words.length, name).toBeGreaterThan(2);
  return words;
}

const step = (patch: Partial<LeaveStep>): LeaveStep => ({ kind: 'MOVED', at: '', by: null, as: null, inPlaceOf: null, comment: null, days: null, before: null, ...patch });
const TEXT = 'leave/leave-text.ts';
/** The windows of the settings of leave, and of the first month that is closed. */
const FORMS = [...LEAVE_SETTING_KEYS, 'CLOSE_FROM' as const].flatMap((key) => SETTING_FORMS[key] ?? []);

describe('leave has the words of the website', () => {
  it.each<[string, string, (key: string) => string]>([
    [TEXT, 'LINE', (kind) => lineText({ kind: kind as LeaveLine['kind'], day: '2027-01-01' })],
    [TEXT, 'STATUS_WORD', (status) => STATUS_WORD[status as LeaveStatus]],
    [TEXT, 'STEP', (kind) => stepText(step({ kind }))],
    [TEXT, 'AS', (as) => deciderText({ as: as as Decider['as'], name: 'Meena', designation: null }).replace('Meena, ', '')],
    [TEXT, 'HAS_IT', (as) => stepText(step({ as: as as Decider['as'] })).replace(/ now$/, '')],
    ['leave/AwayPage.tsx', 'WHY', (why) => awayText({ why: why as Away['why'], part: 'WHOLE' })],
  ])('%s, the table %s', (file, name, wordOf) => {
    const words = table(file, name);
    expect(words.map(([key]) => [key, wordOf(key)])).toEqual(words);
  });

  const halfDay = { typeId: 'casual', shortName: 'Casual', left: 4.5, part: 'SECOND', unpaidDays: 0 } as const;
  const opening = openingProblems({ rows: [{ typeId: 'casual', was: null }], 'days:casual': 'x' });
  const { DATES, TAKE_OUT, CANCEL, TIMES, CANCEL_PERMISSION } = CHANGE_WORDS;
  it.each<[string, string[]]>([
    [TEXT, [OWN_LEAVE, REASON_HELP, ...[...PARTS, ...RECORD_AS].map(({ label }) => label)]],
    ['leave/ChangeLeaveDialogs.tsx', [SEE_FIRST, WRITE_WHY, ...[DATES, TAKE_OUT, CANCEL].flatMap((words) => Object.values(words))]],
    ['leave/RecordLeaveDialog.tsx', [SEE_FIRST, ...Object.values(RECORD_VERB).flatMap((words) => Object.values(words)), recordProblems({ people: [1], typeId: '' }).typeId, recordedName({ name: '' }), 'The others get no leave. The list says why.', 'Open that leave', 'Open that permission']],
    ['leave/LeaveDaysDialogs.tsx', [openingHint(null), ...Object.values(opening), ...Object.values(daysProblems({ typeId: '', days: '', reason: '' }))]],
    ['leave/MonthGrid.tsx', Object.values(MARK_TEXT)],
    ['leave/RequestsPage.tsx', LEAVE_SHOWN.map(({ label }) => label)],
    [TEXT, [LATER_THAN_LAW]],
    ['leave/leave-form.ts', Object.values(rulesOf('OTHER', { ...NEW_RULES, carryOver: 'x', onlySome: true }).wrong)],
    ['leave/RulesFields.tsx', [...Object.values(FIXED), ...Object.values(RULES_TEXT)]],
    ['leave/LeaveTypeDialogs.tsx', [...Object.values(namesWrong({ name: '', shortName: '' })), ...[TYPE_WORDS.RENAME, TYPE_WORDS.ARCHIVE, TYPE_WORDS.TAKE_BACK].flatMap((words) => Object.values(words))]],
    ['leave/LeaveTypeDrawers.tsx', [TYPE_WORDS.ADD, TYPE_WORDS.RULES].flatMap((words) => Object.values(words))],
    ['leave/LeaveTypesPage.tsx', [TYPE_WORDS.RESTORE.done, ...[leaveType(), leaveType({ archived: true })].flatMap(typeActions).map(({ label }) => label)]],
    ['leave/YearEndPage.tsx', [YEAR_WORDS.about, YEAR_WORDS.notHere, ...[YEAR_WORDS.CHANGE, YEAR_WORDS.CONFIRM].flatMap((words) => Object.values(words))]],
    ['leave/OpeningImportPage.tsx', [...IMPORT_WORDS.template.split(/ \d+ /), IMPORT_WORDS.file, IMPORT_WORDS.correct, IMPORT_WORDS.warnings, ...IMPORT_WORDS.changed.split(/\. (?=Nothing)|\.$/), saveQuestion(2).message, saveQuestion(2).confirmLabel]],
    ['settings/settings-text.ts', [...Object.values(SETTING_ABOUT).flatMap((words) => Object.values(words)), ...FORMS.flatMap((form) => (form.kind === 'CHOICES' ? form.choices.map(({ body }) => body) : [])), sinceText({ from: null, by: null })]],
    ['settings/SettingDialogs.tsx', FORMS.flatMap((form) => (form.kind === 'LIST' ? [form.label, ...form.warning.split(/(?<=leave|closed)\. /)] : 'fromHint' in form ? [form.fromHint] : []))],
    ['settings/SettingCard.tsx', [closedNote('CLOSE_FROM'), closedNote('LEAVE_FROM')]],
    ['leave/LeaveTabs.tsx', leaveTabs(true).filter(({ label }) => label !== 'Who is away').flatMap(({ address, label }) => [address, label])],
    ['leave/PersonLeaveDrawer.tsx', [lateText(2).replace('2 days ', ''), ...balanceNotes({ typeId: 'casual', name: '', shortName: '', kind: 'CASUAL', left: 1, creditedThisYear: 1, fromLastYear: null }).map((text) => text.replace('1 ', ''))]],
    ['permission/PermissionDialogs.tsx', [SEE_FIRST, ...[TIMES, CANCEL_PERMISSION].flatMap((words) => Object.values(words)), ...Object.values(PERMISSION_VERB).flatMap((words) => Object.values(words)), ...overChoices(halfDay).map(({ title }) => title)]],
    ['permission/permission-text.ts', Object.values(wrongTimes({ from: '', to: '' }))],
  ])('%s', (file, words) => {
    const text = website(file);
    expect(words.filter((word) => !text.includes(word))).toEqual([]);
  });
});
