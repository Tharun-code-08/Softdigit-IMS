import { addScores, comparison, papersIn, scoreReading, scoreUnread, summary, type ExpectedReading } from './reading-eval';
import { madeUpBill } from './reading-eval-bill';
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

  it('leaves a missed line missed when its neighbour has nearly the same name', () => {
    const shelf: ExpectedReading = { lines: ['Toor dal 1 kg', 'Moong dal 1 kg', 'Chana dal 1 kg'].map((name, i) => ({ names: [name], quantity: i + 1 })) };
    const score = scoreReading(shelf, reading([line({ written: 'Moong dal 1 kg', quantity: 2 }), line({ written: 'Chana dal 1 kg', quantity: 3 })]));
    expect([score.clearLinesFound, score.clearLinesRight, score.extraLines]).toEqual([2, 2, 0]);
  });

  it('counts a paper that gave no reading as missed, not as left out', () => {
    const total = addScores([scoreUnread(expected), scoreReading(expected, reading([line({ english: 'Parle-G 100g', quantity: 20, rate: 5 })]))]);
    expect(total).toMatchObject({ cases: 2, clearLines: 4, clearLinesFound: 1, unreadableLines: 2, unreadableHandled: 1, kindsRight: 1, kindsChecked: 2 });
  });

  it('adds cases and prints the measured numbers against the targets', () => {
    const a = scoreReading(expected, reading([line({ english: 'Parle-G 100g', quantity: 20, rate: 5 })]));
    const lines = summary(addScores([a, a]));
    expect(lines.some((l) => l.includes('target 95%'))).toBe(true);
    expect(lines[0]).toContain('Cases: 2');
  });
});

describe('papersIn', () => {
  it('puts the numbered pages of one paper together, in the order of their numbers', () => {
    expect(papersIn(['bill.expected.json', 'bill-10.jpg', 'bill-2.JPG', 'bill-1.png', 'note.webp', 'note.expected.json', 'read me.txt'])).toEqual([
      { name: 'bill', pages: ['bill-1.png', 'bill-2.JPG', 'bill-10.jpg'], expected: 'bill.expected.json' },
      { name: 'note', pages: ['note.webp'], expected: 'note.expected.json' },
    ]);
  });

  it('keeps a photo with a file of its own as a paper of its own, whatever its name', () => {
    expect(papersIn(['note-1.jpg', 'note-1.expected.json', 'note-2.jpg', 'note-2.expected.json']).map((paper) => paper.pages)).toEqual([['note-1.jpg'], ['note-2.jpg']]);
  });

  it('refuses a photo nobody described, before a run is paid for', () => {
    expect(() => papersIn(['note.jpg'])).toThrow('note.jpg has no note.expected.json');
    expect(() => papersIn(['bill-1.jpg', 'bill-2.expected.json'])).toThrow('bill-1.jpg has no bill.expected.json');
  });
});

describe('comparison', () => {
  it('shows lines found, tokens, time and cost of each run under each other', () => {
    const paper: ExpectedReading = { lines: [{ names: ['Sugar'], quantity: 5 }, { names: ['Salt'], quantity: 2 }] };
    const all = reading([line({ written: 'Sugar', quantity: 5 }), line({ written: 'Salt', quantity: 2 })]);
    const rows = comparison([
      { model: 'old', effort: 'not set', scores: [scoreReading(paper, all), scoreUnread(paper)], notRead: 1, inputTokens: 9_000, outputTokens: 2_000, micros: 62_700, seconds: 21.6 },
      { model: 'new-and-longer', effort: 'high', scores: [scoreReading(paper, all), scoreReading(paper, all)], notRead: 0, inputTokens: 18_000, outputTokens: 3_000, micros: 145_200, seconds: 12 },
    ]);
    expect(rows.map((row) => row.split(/ {2,}/))).toEqual([
      ['Model', 'Effort', 'Papers read', 'Lines found', 'Lines right', 'Made up', 'Tokens in', 'Tokens out', 'Time', 'Cost'],
      ['old', 'not set', '1/2', '2/4', '2/4', '0', '9000', '2000', '22 s', '$0.06'],
      ['new-and-longer', 'high', '2/2', '4/4', '4/4', '0', '18000', '3000', '12 s', '$0.15'],
    ]);
    expect(rows[1].indexOf('1/2')).toBe(rows[2].indexOf('2/2'));
  });
});

describe('madeUpBill', () => {
  const { pages, expected } = madeUpBill();

  it('is four pages of 20 lines, and every page shows its own lines with their figures', () => {
    expect([pages.length, expected.lines.length]).toEqual([4, 80]);
    expected.lines.forEach((item, i) => {
      const shown = [item.names[0], String(item.quantity), item.unit, item.rate!.toFixed(2), item.amount!.toFixed(2)];
      const row = pages[Math.floor(i / 20)].split('\n').find((part) => part.includes(`>${item.names[0]}<`));
      expect([...row!.matchAll(/>([^<]+)</g)].map((match) => match[1])).toEqual([String(i + 1), ...shown]);
      expect(item.amount).toBe(item.quantity! * item.rate!);
    });
    expect(pages[3]).toContain(`Total Rs. ${expected.lines.reduce((sum, item) => sum + item.amount!, 0).toFixed(2)}`);
  });

  it('can be scored to the line: a full reading has all 80, and each missing line costs exactly one', () => {
    const full = expected.lines.map((item) => line({ written: item.names[0], english: item.names[0], quantity: item.quantity!, unit: item.unit!, rate: item.rate!, amount: item.amount! }));
    expect(scoreReading(expected, reading(full, 'SUPPLIER_BILL'))).toMatchObject({ clearLines: 80, clearLinesFound: 80, clearLinesRight: 80, extraLines: 0, kindRight: true });
    full.forEach((_, i) => {
      const score = scoreReading(expected, reading(full.filter((__, at) => at !== i)));
      expect([score.clearLinesFound, score.clearLinesRight, score.extraLines]).toEqual([79, 79, 0]);
    });
  });
});
