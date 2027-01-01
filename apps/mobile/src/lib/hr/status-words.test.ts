import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { statusTone, statusWord, type StatusName } from './status-words';

it('has a word and a colour for a status, also for one of a newer server', () => {
  expect([statusWord('for-hr'), statusTone('for-hr')]).toEqual(['Waiting for HR', 'warning']);
  for (const status of ['on-the-moon' as StatusName, undefined]) expect([statusWord(status), statusTone(status)]).toEqual(['Something new', 'default']);
});

it('has the words and colours of the website for every one of them', () => {
  const website = readFileSync(path.resolve(__dirname, '../../../../web/src/features/hr/ui/status.ts'), 'utf8');
  const tones: Record<string, string> = { neutral: 'default', accent: 'primary' };
  const all = [...website.matchAll(/^ {2}'?([\w-]+)'?: \{ label: '([^']*)', icon: '[^']*', tone: '(\w+)' \}/gm)].map(([, name, label, tone]) => [name, label, tones[tone] ?? tone]);
  expect(all.length).toBeGreaterThan(90);
  expect(all.map(([name]) => [name, statusWord(name as StatusName), statusTone(name as StatusName)])).toEqual(all);
});
