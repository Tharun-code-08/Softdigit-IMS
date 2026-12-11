import { addScores, scoreReading, summary, type ExpectedReading } from './reading-eval';
import type { Reading, ReadingLine } from './reading.types';

const line = (over: Partial<ReadingLine>): ReadingLine => ({ written: '', english: '', code: null, quantity: null, unit: null, rate: null, amount: null, mrp: null, crossedOut: false, note: null, unclear: [], ...over });
const reading = (lines: ReadingLine[], kind: Reading['kind'] = 'PURCHASE_ORDER'): Reading => ({ kind, language: 'en', legibility: 'clear', party: null, date: null, reference: null, total: null, lines, transcript: '', notes: null });

describe('scoreReading', () => {
  const expected: ExpectedReading = {
    kind: 'PURCHASE_ORDER',
    lines: [
      { names: ['Parle-G 100g'], quantity: 20, rate: 5 },
      { names: ['அரிசி', 'rice'], quantity: 25, unit: 'kg' },
      { names: ['smudged'], unreadable: true },
    ],
  };

  it('counts a fully right clear line, a confident wrong figure and a flagged unreadable line', () => {
    const score = scoreReading(
      expected,
      reading([
        line({ written: 'Parle G 100g', english: 'Parle-G 100g', quantity: 20, rate: 5 }),
        line({ written: 'அரிசி', english: 'Rice', quantity: 52, unit: 'kg' }),
        line({ written: '???', english: '???', unclear: ['name'] }),
      ]),
    );
    expect(score.clearLines).toBe(2);
    expect(score.clearLinesRight).toBe(1);
    expect(score.confidentNumbers).toBe(3);
    expect(score.confidentNumbersRight).toBe(2);
    expect(score.unreadableHandled).toBe(1);
    expect(score.kindRight).toBe(true);
  });

  it('does not count a flagged figure as confident, and counts a guessed unreadable line as a miss', () => {
    const score = scoreReading(
      expected,
      reading([
        line({ english: 'Parle-G 100g', quantity: 2, rate: 5, unclear: ['quantity'] }),
        line({ english: 'Rice', quantity: 25, unit: 'kg' }),
        line({ written: 'smudged item', english: 'smudged', quantity: 9 }),
      ]),
    );
    // The flagged quantity is not a figure it was sure about: the rate and the rice quantity are, and both are right.
    expect(score.confidentNumbers).toBe(2);
    expect(score.confidentNumbersRight).toBe(2);
    expect(score.clearLinesRight).toBe(1);
    expect(score.unreadableHandled).toBe(0);
  });

  it('counts lines nothing on the paper explains', () => {
    const score = scoreReading(expected, reading([line({ english: 'Parle-G 100g', quantity: 20, rate: 5 }), line({ english: 'Something invented' })]));
    expect(score.extraLines).toBe(1);
    expect(score.clearLinesFound).toBe(1);
  });

  it('adds cases and prints the measured numbers against the targets', () => {
    const a = scoreReading(expected, reading([line({ english: 'Parle-G 100g', quantity: 20, rate: 5 })]));
    const lines = summary(addScores([a, a]));
    expect(lines.some((l) => l.includes('target 95%'))).toBe(true);
    expect(lines[0]).toContain('Cases: 2');
  });
});
