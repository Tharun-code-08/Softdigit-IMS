import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative, sep } from 'path';

/**
 * Whoever changes what a day of a person is, counts their leave again in the same transaction: a day that became a day off or a
 * holiday gives it back. This spec reads the source and finds the files that write such a day.
 */
const SRC = join(__dirname, '..', '..');
const DAY_TABLES = { hrUsualShift: 'hr_usual_shifts', hrRosterDay: 'hr_roster_days', hrHoliday: 'hr_holidays', hrHolidayShop: 'hr_holiday_shops', hrHomeShop: 'hr_home_shops' };

const COUNT_AGAIN = 'recountLeave(';
/** Days of a closed month stay as they are. */
const ASK_IF_OPEN = 'assertOpen(';
/** What each of them must hold. An empty list: why it need not count is said beside it. */
const WRITERS: Record<string, string[]> = {
  'modules/hr-setup/roster.service.ts': [COUNT_AGAIN, ASK_IF_OPEN],
  'modules/hr-setup/hr-holidays.service.ts': [COUNT_AGAIN, ASK_IF_OPEN],
  // The other day off for work on a holiday, and that day back again.
  'modules/attendance/extra-changes.service.ts': [COUNT_AGAIN, ASK_IF_OPEN],
  // Every change of a job, a joining day or a last day is written here. In a closed month the copies stay as they are, and HR sees what differs.
  'modules/hr-job/job-store.ts': [COUNT_AGAIN],
  'modules/employees/employees.service.ts': ['startJob(', 'followForm('],
  // Only new people, and they have no leave.
  'modules/employee-import/employee-import.service.ts': [],
  // It reads the joining day and writes only whether the pay is hidden.
  'modules/payroll/hidden-pay.service.ts': [],
};

const sourceFiles = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  if (statSync(path).isDirectory()) return sourceFiles(path);
  return name.endsWith('.ts') && !/\.(spec|testing|d)\.ts$/.test(name) ? [path] : [];
});

const WRITE = '(?:create|createMany|createManyAndReturn|update|updateMany|upsert|delete|deleteMany)\\s*\\(';
const writesTable = Object.entries(DAY_TABLES).map(([model, table]) => new RegExp(`\\.${model}\\s*\\.\\s*${WRITE}|\\b(?:INSERT\\s+INTO|DELETE\\s+FROM|UPDATE)\\s+"?${table}\\b`, 'i'));
const writesEmployee = new RegExp(`\\.employee\\s*\\.\\s*${WRITE}|\\b(?:INSERT\\s+INTO|UPDATE)\\s+"?employees\\b`, 'i');
const isDayWriter = (text: string) => writesTable.some((pattern) => pattern.test(text)) || (writesEmployee.test(text) && /\b(?:joiningDate|exitDate|joining_date|exit_date)\b/.test(text));

describe('every change of a day', () => {
  const found = new Map(sourceFiles(SRC).map((path) => [relative(SRC, path).split(sep).join('/'), readFileSync(path, 'utf8')] as const).filter(([, text]) => isDayWriter(text)));

  it('is made in one of the files that are known. A new one changes what a day is: count leave again in the same transaction, and add it here', () => {
    expect([...found.keys()].sort()).toEqual(Object.keys(WRITERS).sort());
  });

  it.each(Object.entries(WRITERS))('%s counts leave again, and asks whether the month is open', (file, needed) => {
    for (const call of needed) expect(found.get(file)).toContain(call);
  });
});
