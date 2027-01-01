import { scoreDeal, type DealFacts } from './deal-score';

const NOW = new Date('2027-03-20T10:00:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);
const day = (text: string) => new Date(`${text}T00:00:00Z`);
const deal = (more: Partial<DealFacts> = {}): DealFacts => ({ chance: 40, value: 5000, expectedOn: day('2027-04-01'), today: day('2027-03-20'), stageAt: daysAgo(2), lastAt: daysAgo(1), planned: true, quotation: null, ...more });
const words = (more: Partial<DealFacts>) => scoreDeal(deal(more), NOW).reasons.map((one) => one.text);

describe('the score of a deal', () => {
  it('starts from the chance of its stage and says each reason', () => {
    expect(scoreDeal(deal(), NOW)).toEqual({ score: 45, reasons: [{ good: true, text: 'The next step is planned' }] });
    expect(scoreDeal(deal({ quotation: 'ACCEPTED' }), NOW).score).toBe(65);
    expect(scoreDeal(deal({ planned: false }), NOW)).toEqual({ score: 25, reasons: [{ good: false, text: 'Nothing is planned next' }] });
  });

  it('a day that is today has not passed', () => {
    expect(words({ expectedOn: day('2027-03-20') })).not.toContain('The day it was expected by has passed');
    expect(words({ expectedOn: day('2027-03-19') })).toContain('The day it was expected by has passed');
  });

  it('counts quiet and long from their day on', () => {
    expect(words({ lastAt: daysAgo(13), stageAt: daysAgo(29) })).toEqual(['The next step is planned']);
    expect(words({ lastAt: daysAgo(14), stageAt: daysAgo(30) })).toEqual(['The next step is planned', 'Nothing happened for 14 days', 'It is in this stage for 30 days']);
  });

  it('is never certain and never hopeless', () => {
    expect(scoreDeal(deal({ chance: 90, quotation: 'ACCEPTED' }), NOW).score).toBe(99);
    expect(scoreDeal(deal({ chance: 10, planned: false, expectedOn: day('2027-01-01'), lastAt: daysAgo(60), stageAt: daysAgo(60), value: null }), NOW).score).toBe(1);
  });
});
