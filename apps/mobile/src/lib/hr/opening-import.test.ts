import { expect, it } from 'vitest';
import { canSaveText, IMPORT_WORDS, notYetText, saveQuestion, savedText } from './opening-import';

it('says what the check found, and asks before it saves', () => {
  expect([notYetText(1), notYetText(3)]).toEqual(['Nothing can be saved yet: 1 error', 'Nothing can be saved yet: 3 errors']);
  expect([canSaveText(1), saveQuestion(14).title]).toEqual(['The balances of 1 person can be saved', 'Save the opening balances of 14 people?']);
  expect(IMPORT_WORDS.template).toContain('at most 500 people');
});

it('says for whom something changed', () => {
  expect(savedText({ people: 14, changed: 1 })).toEqual({ title: 'Opening balances of 14 people saved', body: '1 person had no number before, or another one.' });
  expect(savedText({ people: 14, changed: 0 }).body).toBe('Every number was here already, so nothing changed.');
});
