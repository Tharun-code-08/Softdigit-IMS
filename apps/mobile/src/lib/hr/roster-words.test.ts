import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { assignProblems, CHANGES, dateProblems, startEmpty, WHAT } from './assign-form';
import { ALL_SHOPS, APPLIES_TO, HOLIDAY_KIND, holidayProblems, startHoliday } from './holiday-text';
import { FORMATS, QUICK, REPORTS, REPORT_WORDS } from './report-text';
import { HINT_TEXT } from './roster-hints';
import { WEEKDAYS } from './roster-text';
import { ASSIGN_WORDS, HOLIDAY_WORDS, ROSTER_TABS, ROSTER_WORDS, SHIFT_WORDS, SHOP_WORDS } from './roster-words';
import { NAME_MISSING, TIMES_MISSING } from './shift-form';
import { WARNING_TEXT } from './shift-times';
import { NO_LOCATION_CHOICES, OUTSIDE_CHOICES } from './shop-rules-form';

/** The website's files are read as text: they use its own `@/` names, which lead elsewhere here. */
const website = (...files: string[]) => files.map((file) => readFileSync(path.resolve(__dirname, '../../../../web/src/features/hr', file), 'utf8')).join('\n');
/** Every sentence in a table of words, however deep. */
const wordsOf = (table: unknown): string[] => (typeof table === 'string' ? [table] : Object.values(table as object).flatMap(wordsOf));
/** A short word is a part of other ones, so it has to stand by itself there: in quotes, or between tags. */
const LONG = 15;
const has = (source: string, words: string) => (words.length >= LONG ? [words] : [`'${words}'`, `"${words}"`, `>${words}<`]).some((found) => source.includes(found));

const nobody = startEmpty('2026-12-23').form;

it.each<[string, unknown, string[]]>([
  ['the pages of the roster', [ROSTER_TABS, ROSTER_WORDS], ['roster/RosterTabs.tsx', 'roster/RosterPage.tsx']],
  ['assigning shifts', [WHAT.map(({ title, body }) => [title, body]), CHANGES.map(({ label }) => label), ASSIGN_WORDS], ['roster/AssignDialog.tsx', 'roster/TakeBackUsualDialog.tsx']],
  ['what is missing there', [assignProblems({ ...nobody, weeklyOffs: [0, 1, 2, 3] }, { hasShift: false, needsReason: true }), dateProblems({ what: 'days', from: '', to: '' }), dateProblems({ what: 'days', from: '2026-12-02', to: '2026-12-01' })], ['roster/assign-form.ts']],
  ['the limits of a week and of a shift', [HINT_TEXT, WARNING_TEXT, WEEKDAYS], ['roster/roster-hints.ts', 'roster/shift-times.ts', 'roster/roster-text.ts']],
  ['the shifts', [SHIFT_WORDS, NAME_MISSING, TIMES_MISSING], ['roster/ShiftsPage.tsx', 'roster/ShiftDialogs.tsx', 'roster/ShiftTimesFields.tsx', 'roster/shift-form.ts']],
  ['the holidays', [HOLIDAY_WORDS, HOLIDAY_KIND, ALL_SHOPS, APPLIES_TO[1].title, holidayProblems({ ...startHoliday(null), allShops: false }, true)], ['roster/HolidaysPage.tsx', 'roster/HolidayDialogs.tsx', 'roster/holiday-text.ts']],
  ['the rules of a shop', [SHOP_WORDS, OUTSIDE_CHOICES.map(({ title, body }) => [title, body]), NO_LOCATION_CHOICES.map(({ title, body }) => [title, body])], ['roster/ShopRulesPage.tsx', 'roster/ShopRulesDrawer.tsx']],
  ['the reports', [REPORTS, REPORT_WORDS, QUICK.map(({ label }) => label), FORMATS], ['HrApp.tsx', 'reports/report-text.ts', 'reports/ReportFrame.tsx', 'reports/PeopleReport.tsx', 'reports/DaysReport.tsx', 'reports/ReportNotes.tsx', 'reports/JoinersLeaversReport.tsx']],
])('%s has the words of the website', (_name, table, files) => {
  const source = website(...files);
  expect(wordsOf(table).length).toBeGreaterThan(1);
  expect(wordsOf(table).filter((words) => !has(source, words))).toEqual([]);
});
