import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { DAY_HEADERS, DAY_WORDS } from './attendance-day';
import { MONTH_WORDS } from './attendance-month';
import { APPROVALS_NOT_FOR_YOU, LEAVE_NOT_FOR_YOU, NOT_FOR_YOU, NOT_SWITCHED_ON } from './attendance-words';
import { CHECK_IN_WORDS, NO_HOME_SHOP, WAYS } from './check-in-text';
import { KINDS } from './correct-many';
import { GROUPS } from './day-text';
import { FACE_STATES, FACE_WORDS } from './face-text';
import { SELFIE_WORDS, SHOW, WHO_TITLE, WHO_WORDS } from './selfie-check';

/** The website's files are read as text: they use its own `@/` names, which lead elsewhere here. */
const website = (...files: string[]) => files.map((file) => readFileSync(path.resolve(__dirname, '../../../../web/src/features/hr', file), 'utf8')).join('\n');
/** Every sentence in a table of words, however deep. */
const wordsOf = (table: unknown): string[] => (typeof table === 'string' ? [table] : Object.values(table as object).flatMap(wordsOf));
/** A short word is a part of other ones, so it has to stand by itself there: in quotes, or between tags. */
const LONG = 15;
const has = (source: string, words: string) => (words.length >= LONG ? [words] : [`'${words}'`, `"${words}"`, `>${words}<`]).some((found) => source.includes(found));

it.each<[string, unknown, string[]]>([
  ['who may see attendance, approvals and leave', [NOT_FOR_YOU, APPROVALS_NOT_FOR_YOU, LEAVE_NOT_FOR_YOU, NOT_SWITCHED_ON], ['HrApp.tsx', 'roster/AttendanceSwitch.tsx']],
  ['a day', DAY_WORDS, ['attendance/AttendancePage.tsx']],
  ['a month', MONTH_WORDS, ['attendance/AttendanceMonthPage.tsx', 'attendance/MonthTable.tsx']],
  ['many days at once', KINDS.map(({ title, body }) => [title, body]), ['attendance/CorrectDialog.tsx']],
  ['the selfies', [SHOW, SELFIE_WORDS, WHO_TITLE, WHO_WORDS], ['attendance/SelfieCheckPage.tsx']],
  ['the way of checking in', [WAYS, NO_HOME_SHOP, CHECK_IN_WORDS], ['employees/check-in-text.ts', 'employees/CheckInCard.tsx', 'employees/CheckInRuleDialog.tsx']],
  ['the face check', [Object.values(FACE_STATES).map(({ text }) => text), FACE_WORDS], ['employees/FaceCard.tsx']],
])('%s has the words of the website', (_name, table, files) => {
  const source = website(...files);
  expect(wordsOf(table).length).toBeGreaterThan(1);
  expect(wordsOf(table).filter((words) => !has(source, words))).toEqual([]);
});

it('the groups of a day are those of the website, in its order', () => {
  const [, groups = ''] = /const GROUPS[^=]*= \[([\s\S]*?)\n\];/.exec(website('attendance/day-text.ts').replace(/\r/g, '')) ?? [];
  const found = [...groups.matchAll(/\{ value: '([^']*)', label: '([^']*)'[^}]*\}/g)].map(([line, value, label]) => [value, label, line.includes('onlyWithPeople')]);
  expect(found.length).toBeGreaterThan(5);
  expect(GROUPS.map(({ value, label, onlyWithPeople }) => [value, label, onlyWithPeople === true])).toEqual(found);
});

it('the file of a day has the columns of the website', () => {
  const [, columns = ''] = /const EXPORT[^=]*= \[([\s\S]*?)\n\];/.exec(website('attendance/AttendancePage.tsx').replace(/\r/g, '')) ?? [];
  const headers = [...columns.matchAll(/\{ header: '([^']*)'/g)].map(([, header]) => header);
  expect(headers.length).toBeGreaterThan(10);
  expect(DAY_HEADERS).toEqual(headers);
});
