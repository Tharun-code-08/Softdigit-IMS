import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ABOUT, DAYS_FOR_PAY, HALF_CHOICES, monthFile, MONTH_STATUS, MONTH_WORDS, nothingOpenText, OPEN_KIND, paidDayAbout } from './month-text';
import { OPEN_KINDS } from './month-types';

/** The website's files are read as text: they use its own `@/` names, which lead elsewhere here. */
const website = (file: string) => readFileSync(path.resolve(__dirname, '../../../../web/src', file), 'utf8').replace(/\r/g, '');
const TEXT = 'features/hr/months/month-text.ts';

describe('month close has the words of the website', () => {
  it('for every kind of what is open, and for how a month stands', () => {
    const kinds = [...website(TEXT).matchAll(/^ {2}([A-Z_]+): \{ many: '([^']*)', one: '([^']*)' \}/gm)].map(([, kind, many, one]) => [kind, { many, one }]);
    expect(kinds).toEqual(Object.entries(OPEN_KIND));
    expect(website('hooks/use-hr-months.ts')).toContain(`OPEN_KINDS = [${OPEN_KINDS.map((kind) => `'${kind}'`).join(', ')}]`);
    expect(website(TEXT)).toContain(`{ ${Object.entries(MONTH_STATUS).map(([status, name]) => `${status}: '${name}'`).join(', ')} }`);
  });

  const { about, unsettled, ...windows } = MONTH_WORDS;
  /** Without the names of the buttons that open a window: those are on the page. */
  const inWindow = Object.values(windows).flatMap((words) => Object.entries(words).flatMap(([name, text]): string[] => (name === 'open' ? [] : [text].flat() as string[]))).filter((text) => text !== DAYS_FOR_PAY);
  const onPage = Object.values(windows).flatMap((words) => ('open' in words ? [words.open] : []));
  const [header] = monthFile('2026-12', []).content.replace('\uFEFF', '').split('\r\n');
  it.each<[string, string[]]>([
    [TEXT, [...Object.values(ABOUT), paidDayAbout('2026-12').split('stays. ')[1], ...header.split(',')]],
    ['features/hr/months/MonthDialogs.tsx', [...inWindow, ...Object.values(unsettled), ...HALF_CHOICES.map(({ label }) => label)]],
    ['features/hr/months/MonthClosePage.tsx', [about, ...onPage, nothingOpenText('2026-12', 's1', '2027-01-05'), nothingOpenText('2027-01', undefined, '2027-01-05'), nothingOpenText('2026-12', undefined, '2027-01-05')]],
  ])('%s', (file, words) => {
    const text = website(file);
    expect(words.length).toBeGreaterThan(3);
    expect(words.filter((word) => !text.includes(word))).toEqual([]);
  });
});
