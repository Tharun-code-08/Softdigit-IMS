import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { broughtBackText, DISCARD_DRAFT, heldForm, insteadOfForm, stageOf } from './kept-form';

it('a held save has the request and the form as it was shown', () => {
  expect(heldForm({ request: { customerId: 'c1' }, shown: { remarks: 'x' } })).toEqual({ request: { customerId: 'c1' }, shown: { remarks: 'x' } });
});

it('one of an older version is the request itself', () => {
  for (const body of [{ customerName: 'Ravi Stores' }, { request: 'a field of that name' }, null]) expect(heldForm(body)).toEqual({ request: body, shown: null });
});

it('a save that is being asked about is not known yet', () => {
  expect((['loading', 'ready', 'sending', 'unknown', 'checking', 'saved'] as const).map(stageOf)).toEqual(['open', 'open', 'sending', 'unknown', 'unknown', 'saved']);
});

it('a form stays while the end of its save is not known, whatever has become of the record', () => {
  const over = { over: 'DN-1 already has an e-way bill.', isOffered: false, notHere: 'Not here.' };
  for (const phase of ['loading', 'sending', 'unknown', 'checking', 'saved'] as const) expect([phase, insteadOfForm(phase, over)]).toEqual([phase, null]);
  expect(insteadOfForm('ready', over)).toEqual({ text: over.over, isOver: true });
});

it('a form that is only not offered to this person keeps its draft', () => {
  expect(insteadOfForm('ready', { over: null, isOffered: false, notHere: 'Not here.' })).toEqual({ text: 'Not here.', isOver: false });
  expect(insteadOfForm('ready', { over: null, isOffered: true, notHere: 'Not here.' })).toBeNull();
});

it('a draft says in the words of the website that it was brought back', () => {
  const text = broughtBackText(Date.parse('2026-12-31T05:12:00Z'));
  expect(text).toBe('Your unsaved entries were brought back. Last saved 31 Dec, 10:42.');
  const website = readFileSync(path.resolve(__dirname, '../../../../web/src/components/shared/draft-notice.tsx'), 'utf8');
  for (const words of ['Your unsaved entries were brought back.', 'Last saved', DISCARD_DRAFT.confirmLabel]) expect(website, words).toContain(words);
});
