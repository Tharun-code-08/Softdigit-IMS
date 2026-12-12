import { parseReading } from './reading.schema';

const read = (written: string, quantity: number, transcript = written) =>
  parseReading(
    JSON.stringify({
      kind: 'PURCHASE_ORDER',
      language: 'en',
      legibility: 'clear',
      party: null,
      date: null,
      reference: null,
      total: null,
      lines: [{ written, english: written, code: null, quantity, unit: null, rate: null, amount: null, mrp: null, crossedOut: false, note: null, unclear: [] }],
      transcript,
      notes: null,
    }),
  ).reading.lines[0].unclear;

describe('a quantity that is the pack size multiplied into the count', () => {
  it.each([
    ['Rice 5kg x 10', 50, undefined],
    ['Rice 5kg', 50, 'Rice 5kg x 10'],
    ['Parle-G 10x2', 20, undefined],
    ['Soap x10 (5 box)', 50, undefined],
    ['அரிசி ௫ கிலோ x ௧௦', 50, undefined],
  ])('is marked unclear: %s read as %d', (written, quantity, transcript) => {
    expect(read(written as string, quantity as number, transcript as string | undefined)).toEqual(['quantity']);
  });

  it.each([
    ['Rice 5kg x 10', 10, undefined],
    ['Rice 5kg', 10, 'Rice 5kg 10 bag'],
    ['Oil 1,000 ml 2 dozen', 2, undefined],
    ['Sugar half bag', 0.5, undefined],
    ['Widget E2E-MXKL9NXT', 4, undefined],
    ['Parle-G 100g', 20, 'Parle-G 100g 20'],
  ])('is left alone when the figure is on the line: %s read as %d', (written, quantity, transcript) => {
    expect(read(written as string, quantity as number, transcript as string | undefined)).toEqual([]);
  });
});
