import { dataFigures, isKnown, isWorkedOut, numbersIn, numbersReturned, numbersSaid, isPartOf, partsOf, wantsSum } from './data-figures';

const valuesOf = (reply: string) => dataFigures(reply).map(({ value }) => value);

describe('the figures of a reply that say something of the business', () => {
  it.each<[string, number[]]>([
    ['In Pune, **Blue Pen** is low: 2 left, minimum 20.', [2, 20]],
    ['Pune me Blue Pen 2 bache hain.', [2]],
    ['पुणे में ब्लू पेन के 2 पीस बचे हैं', [2]],
    ['पुणे में २ बचे', [2]],
    ['புனேயில் Blue Pen 2 இருக்கிறது', [2]],
    ['குறைந்தபட்சம் 20 வேண்டும்', [20]],
    ['Pune: Blue Pen - 2, Steel Ruler - 5', [2, 5]],
    ['Blue Pen: 2', [2]],
    ['3 orders today, Rs. 500 is due', [3, 500]],
    ['₹1.48 lakh in sales', [148_000]],
    ['GST 90000 hai', [90_000]],
    ['You have 7 blue pens in stock.', [7]],
    ['Rice: ~₹84k', [84_000]],
    ['Dal 1 kg: 62 pcs left.', [1, 62]],
  ])('%s', (reply, values) => expect(valuesOf(reply)).toEqual(values));

  it.each([
    '1. Open **Products**\n2. Tap Add',
    'Which 2 products do you mean?',
    'Kitne chahiye, 2 ya 5 pcs?',
    'It is due by 20 January, or on 12th Dec 2026.',
    'INV-0042 and PO 12 are confirmed.',
    'The shop opens at 6 pm.',
    'Draft #7 is waiting.',
    'You can send up to 4 photos at a time.',
    'For example: 50 pcs of Blue Pen from Acme.',
    'जैसे: 50 पीस ब्लू पेन',
    'GST is 18% on this.',
    '19 दिसंबर को',
    'Go to Stock → Move stock, page 2.',
    'You are welcome!',
    'A gross is 144 pcs.',
    '1 kg mein 1,000 grams hote hain.',
    'ஒரு கிலோவில் 1000 கிராம்.',
    'If you sell 5 pcs a day, set it to 20.',
    'Call them: 9876543210.',
  ])('are none in: %s', (reply) => expect(valuesOf(reply)).toEqual([]));
});

describe('what is known', () => {
  it('takes no number out of a code, the number of a document or an id', () => {
    expect(numbersIn('PEN01 INV-0042 ₹1,250 Rs500 25kg x5 0b6a2c1e-7d4f-4a2b-9c3d-1e2f3a4b5c6d')).toEqual([1250, 500, 25, 5]);
  });

  it('hears numbers in words, and "do" only where it is two', () => {
    expect([numbersSaid('pachaas blue pen'), numbersSaid('do pen mangwao'), numbersSaid('५० पेन'), numbersSaid('ரெண்டு பேனா')]).toEqual([[50], [2], [50], [2]]);
    expect([numbersSaid('how do I add a product'), numbersSaid('what do we owe')]).toEqual([[], []]);
  });

  it('hears a number of several words', () => {
    for (const [said, number] of [['five hundred pens', 500], ['do sau pachaas', 250], ['twenty five', 25], ['2 lakh', 200_000], ['दो सौ पचास', 250], ['2 dozen', 24], ['ek darjan', 12]] as const) expect([said, numbersSaid(said)]).toEqual([said, expect.arrayContaining([number])]);
    expect(numbersSaid('10 12 15')).toEqual([10, 12, 15]);
  });

  it('knows a part of a list, and how long ago a day was', () => {
    const rows = [['Pune', 10], ['Chennai', 20], ['Pune', 30]].map(([city, due]) => ({ city, due, on: '2026-12-28' }));
    const parts = new Set(partsOf(JSON.stringify(rows), '2027-01-02'));
    for (const value of [5, 40, 50]) expect([value, parts.has(value)]).toEqual([value, true]);
    for (const value of [0, 45]) expect([value, parts.has(value)]).toEqual([value, false]);
    // Nothing is known to be 0 but where a list came back empty.
    expect(partsOf('{"rows":[]}')).toEqual([0]);
    expect(isWorkedOut(0, new Set([40, 50]))).toBe(false);
  });

  it('takes a part only as exactly as it is written', () => {
    const parts = new Set([67_550]);
    expect([isPartOf(67_550, parts), isPartOf(67_600, parts), isPartOf(68_000, parts), isPartOf(67_500, parts, 6_750)]).toEqual([true, true, true, true]);
    expect([isPartOf(67_700, parts), isPartOf(67_551, parts)]).toEqual([false, false]);
  });

  it('knows a figure as roughly as it is written', () => {
    const near = (reply: string, real: number) => dataFigures(reply).every(({ value, slack }) => isKnown(value, new Set([real]), slack));
    expect([near('₹1.2 lakh', 118_400), near('about 50 pcs', 48), near('लगभग ₹1.2 लाख', 118_400)]).toEqual([true, true, true]);
    expect([near('₹1.2 lakh', 131_000), near('50 pcs', 48), near('about 50 pcs', 40)]).toEqual([false, false, false]);
  });

  it('knows how long a list is and what its columns add up to', () => {
    const numbers = new Set(numbersReturned('[{"name":"Asha","due":"52000"},{"name":"Kumar","due":"31250"},{"name":"Devi","due":"1000"}]'));
    for (const value of [52_000, 84_250, 3, 2]) expect([value, numbers.has(value)]).toEqual([value, true]);
    expect(numbers.has(4)).toBe(false);
    expect(numbersReturned('{"cut short": 12, "rows": [{"a"')).toEqual([12]);
  });

  it('knows a figure by its rounding', () => {
    expect([isKnown(148_000, new Set([148_250])), isKnown(149, new Set([148.6]))]).toEqual([true, true]);
    expect([isKnown(36_000, new Set([48_500])), isKnown(21, new Set([20])), isKnown(1_010, new Set([1_000]))]).toEqual([false, false, false]);
  });

  it('can be worked out of two, of all together, or of dozens', () => {
    expect([isWorkedOut(1250, new Set([50, 25])), isWorkedOut(70_500, new Set([52_000, 18_500])), isWorkedOut(24, new Set([2])), isWorkedOut(100, new Set([25, 40, 35]))]).toEqual([true, true, true, true]);
    expect(isWorkedOut(2, new Set([4, 20]))).toBe(false);
  });

  it('is added up only for who asks for it, or brings a number', () => {
    for (const said of ['what is the total of those?', 'sab mila kar?', 'कुल कितना?', 'மொத்தம்?', '50 pens at 25']) expect([said, wantsSum(said)]).toEqual([said, true]);
    for (const said of ['And for Pune?', 'aur pune mein?', 'और पुणे में?', 'புனேவில்?']) expect([said, wantsSum(said)]).toEqual([said, false]);
  });
});
