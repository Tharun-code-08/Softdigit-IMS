import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { broughtBackText, DISCARD_DRAFT, heldForm, stageOf } from './kept-form';

it('a held save has the request and the form as it was shown', () => {
  expect(heldForm({ request: { customerId: 'c1' }, shown: { remarks: 'x' } })).toEqual({ request: { customerId: 'c1' }, shown: { remarks: 'x' } });
});

it('one of an older version is the request itself', () => {
  for (const body of [{ customerName: 'Ravi Stores' }, { request: 'a field of that name' }, null]) expect(heldForm(body)).toEqual({ request: body, shown: null });
});

it('a save that is being asked about is not known yet', () => {
  expect((['loading', 'ready', 'sending', 'unknown', 'checking', 'saved'] as const).map(stageOf)).toEqual(['open', 'open', 'sending', 'unknown', 'unknown', 'saved']);
});

it('a draft says in the words of the website that it was brought back', () => {
  const text = broughtBackText(Date.parse('2026-12-31T05:12:00Z'));
  expect(text).toBe('Your unsaved entries were brought back. Last saved 31 Dec, 10:42.');
  const website = readFileSync(path.resolve(__dirname, '../../../../web/src/components/shared/draft-notice.tsx'), 'utf8');
  for (const words of ['Your unsaved entries were brought back.', 'Last saved', DISCARD_DRAFT.confirmLabel]) expect(website, words).toContain(words);
});
