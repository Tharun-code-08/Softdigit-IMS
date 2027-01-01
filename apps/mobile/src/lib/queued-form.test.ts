import { describe, expect, it } from 'vitest';
import { answersSent, backAt, explainExpiry, keptAnswers, lineName, savedWords } from './queued-form';

describe('the company’s own fields of a queued document', () => {
  it('are shown again as they were typed', () => {
    expect(answersSent({ weight: 2.5, grade: 'a', fragile: false, marks: ['a', 'b'], note: null })).toEqual({ weight: '2.5', grade: 'a', fragile: false, marks: ['a', 'b'], note: null });
  });

  it('are none where nothing was sent, or nothing one can show', () => {
    for (const sent of [undefined, null, 'x', ['a']]) expect(answersSent(sent)).toEqual({});
    expect(answersSent({ odd: { a: 1 }, mixed: ['a', 1] })).toEqual({});
  });

  it('are none in the form of an earlier build', () => {
    expect([keptAnswers(undefined), keptAnswers(['a']), keptAnswers({ grade: 'a' })]).toEqual([{}, {}, { grade: 'a' }]);
  });
});

describe('a line that was taken out', () => {
  const idOf = (line: { id: string }) => line.id;
  const [a, b, c] = ['a', 'b', 'c'].map((id) => ({ id }));

  it('goes back to its place, once', () => {
    expect(backAt([a, c], b, 1, idOf)).toEqual([a, b, c]);
    expect(backAt([a], c, 2, idOf)).toEqual([a, c]);
    expect(backAt([a, b], b, 0, idOf)).toEqual([a, b]);
  });
});

it('a line is named by the code and the name of its product', () => {
  expect(lineName({ productCode: 'RICE1', description: 'Basmati' })).toBe('RICE1 — Basmati');
});

describe('once the server has the document', () => {
  const words = { name: 'GR-7', posted: (name: string) => `${name} saved and posted`, explain: explainExpiry };

  it('says what has become of it, whichever button was pressed', () => {
    expect(savedWords({ posted: true, postError: null }, 'post', words)).toEqual({ said: 'GR-7 saved and posted', problem: null });
    expect(savedWords({ posted: true, postError: null }, 'draft', words).said).toBe('GR-7 saved and posted');
    expect(savedWords({ posted: false, postError: null }, 'draft', words)).toEqual({ said: 'GR-7 saved as a draft', problem: null });
  });

  it('says why it was not posted, and what to do about a missing date', () => {
    expect(savedWords({ posted: false, postError: 'Only 1 in stock' }, 'post', words).problem).toBe('GR-7 was not posted: Only 1 in stock');
    expect(savedWords({ posted: false, postError: 'Expiry date is required before posting' }, 'post', words).problem).toBe('GR-7 was not posted: Expiry date is required before posting. Add the date to this draft on the website, then post it.');
    expect(savedWords({ posted: false, postError: null }, 'post', words).problem).toBe('GR-7 was not posted: open it and post it.');
  });
});
