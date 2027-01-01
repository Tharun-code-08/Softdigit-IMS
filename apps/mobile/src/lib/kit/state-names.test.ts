import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { stateChoices, STATES } from './state-names';

const names = (kept: string) => stateChoices(kept).map(({ value }) => value);

it('the states are those that the website offers', () => {
  const website = readFileSync(path.resolve(__dirname, '../../../../web/src/lib/gst-states.ts'), 'utf8');
  const listed = [...website.matchAll(/\{ code: '\d\d', name: '([^']+)', abbr: '([A-Z]{2})'(, legacy: true)? \}/g)];
  expect(listed.length).toBeGreaterThan(35);
  expect(Object.fromEntries(listed.map(([, name, short]) => [short, name]))).toEqual(STATES);
  expect([...names('')].sort()).toEqual(listed.filter(([, , , legacy]) => !legacy).map(([, name]) => name).sort());
});

it('what an old record has in its own words stays a choice', () => {
  expect([names('Tamilnadu')[0], names('Tamil Nadu').filter((name) => name === 'Tamil Nadu').length, names('  ').length]).toEqual(['Tamilnadu', 1, names('').length]);
});
