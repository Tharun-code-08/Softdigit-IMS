import { expect, it } from 'vitest';
import { GROUPS, STATE, summaryOf, titleOf, type SetupLine } from './setup-text';
import { statusWord } from './status-words';

const line = (key: string, patch: Partial<SetupLine> = {}): SetupLine => ({ key, group: 'PEOPLE', state: 'DONE', count: 0, text: 'Everybody has one.', to: '/hr/employees', ...patch });

it('counts what is missing apart from what is only worth a look', () => {
  expect(summaryOf([line('a', { state: 'LOOK' })])).toEqual({ tone: 'success', title: 'Nothing is missing', message: '1 line is worth a look, but stops nothing.' });
  expect(summaryOf([line('a', { state: 'MISSING' }), line('b', { state: 'LOOK' })])).toMatchObject({ title: '1 thing is missing', message: '1 more is worth a look, but stops nothing.' });
  expect(summaryOf([line('a')]).title).toBe('Everything is done');
});

it('shows a line it does not know with the sentence of the server', () => {
  expect(titleOf(line('newLine', { state: 'LOOK', text: 'Something new.' }))).toBe('Something new.');
  expect(titleOf(line('birthDate'))).toBe('Dates of birth');
});

it('has the groups and the words of the website', () => {
  expect(GROUPS.map(({ title }) => title)).toEqual(['People', 'Attendance', 'Leave']);
  expect([STATE.DONE, STATE.MISSING, STATE.LOOK].map(statusWord)).toEqual(['Done', 'Missing', 'Worth a look']);
});
