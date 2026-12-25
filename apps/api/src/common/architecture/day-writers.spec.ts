import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative, sep } from 'path';

/**
 * Leave takes only the days on which somebody would work. Whatever writes to one of these tables, or to the days on which
 * somebody works here, must have the leave of these people counted again in the same transaction, with `recountLeave`.
 * This spec fails in the pull request that adds a file that writes there: count the leave again, then add the file here.
 */
const TABLES = 'hrUsualShift|hrRosterDay|hrHoliday|hrHolidayShop|hrHomeShop';
const SQL = 'hr_usual_shifts|hr_roster_days|hr_holidays|hr_holiday_shops|hr_home_shops';
const WRITE = new RegExp(String.raw`\.(?:${TABLES})\s*\.\s*(?:create|update|upsert|delete)\w*\s*\(|\b(?:INSERT\s+INTO|DELETE\s+FROM|UPDATE)\s+"?(?:${SQL})\b`);

const COUNTS_AGAIN = ['modules/hr-job/job-store.ts', 'modules/hr-setup/hr-holidays.service.ts', 'modules/hr-setup/roster.service.ts'];
/** They only add people who are new, so nobody has leave yet. */
const NEW_PEOPLE_ONLY = ['modules/employee-import/employee-import.service.ts'];

const SRC = join(__dirname, '..', '..');
const sources = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  if (statSync(path).isDirectory()) return sources(path);
  return name.endsWith('.ts') && !name.endsWith('.spec.ts') ? [path] : [];
});

describe('whatever changes a working day', () => {
  const writers = sources(SRC).map((path) => ({ file: relative(SRC, path).split(sep).join('/'), text: readFileSync(path, 'utf8') })).filter(({ text }) => WRITE.test(text));

  it('is known here', () => {
    expect(writers.map(({ file }) => file).sort()).toEqual([...COUNTS_AGAIN, ...NEW_PEOPLE_ONLY].sort());
  });

  it.each(COUNTS_AGAIN)('%s counts the leave again', (file) => {
    expect(writers.find((one) => one.file === file)!.text).toMatch(/await recountLeave\(tx, /);
  });
});
