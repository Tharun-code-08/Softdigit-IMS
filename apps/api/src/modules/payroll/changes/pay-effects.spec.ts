import { formatDay, parseDay, type PayLineEntry, type PayLineSpan, replayPayLines } from '../pay-lines';
import { effectsOfYes } from './pay-effects';

const NOW = new Date('2026-12-26T06:30:00Z');
const [DECEMBER_26, FEBRUARY_2] = [parseDay('2026-12-26'), parseDay('2027-02-02')];

/** Lines typed one after the other, each as it counts once all of them are there. */
function typed(...entries: [id: string, from: string, typedOn: string][]): (PayLineEntry & PayLineSpan)[] {
  const lines = entries.map(([id, from, on], at): PayLineEntry => ({ id, effectiveFrom: parseDay(from), typedOn: parseDay(on), createdAt: new Date(parseDay(on).getTime() + at), endedOn: null, endedAt: null, voidedAt: null }));
  const ends = replayPayLines(lines);
  return lines.map((line) => ({ ...line, ...ends.get(line.id)! }));
}
function yes(lines: ReturnType<typeof typed>, day: string, { lineId = null, lastDay = null, today = DECEMBER_26 }: { lineId?: string | null; lastDay?: Date | null; today?: Date } = {}) {
  const { until, others } = effectsOfYes(lines, { lineId, day: parseDay(day), lastDay }, NOW, today);
  return { until: until && formatDay(until), others: others.map(({ line, effect, until: last }) => `${line.id} ${effect}${last ? ` ${formatDay(last)}` : ''}`) };
}

describe('what a yes does to other pay of the same part', () => {
  const planned = typed(['now', '2026-01-01', '2026-01-01'], ['planned', '2027-02-01', '2026-12-20']);

  it('planned pay stays and ends the new pay, until its first day has come: then it is taken out', () => {
    expect(yes(planned, '2027-01-01')).toEqual({ until: '2027-01-31', others: ['planned STAYS'] });
    expect(yes(planned, '2027-01-01', { today: FEBRUARY_2 })).toEqual({ until: null, others: ['planned TAKEN_OUT'] });
  });

  it('pay that began after a day in the past is taken out, and what was before that day is not named', () => {
    const lines = typed(['first', '2026-01-01', '2026-01-01'], ['second', '2026-11-01', '2026-11-01'], ['third', '2026-12-01', '2026-12-01']);
    expect(yes(lines, '2026-11-15')).toEqual({ until: null, others: ['third TAKEN_OUT'] });
  });

  it('an end leaves what is planned after it', () => {
    expect(yes(planned, '2027-01-15', { lineId: 'now' })).toEqual({ until: null, others: ['planned STAYS'] });
  });

  it('after a mistake the pay before it goes on, and pay that it had taken out counts again', () => {
    expect(yes(planned, '2027-01-31', { lineId: 'planned' })).toEqual({ until: null, others: ['now CHANGES'] });
    const corrected = typed(['first', '2027-01-01', '2026-12-01'], ['second', '2027-01-01', '2026-12-02']);
    expect(yes(corrected, '2026-12-31', { lineId: 'second' })).toEqual({ until: null, others: ['first COMES_BACK'] });
  });

  it('nothing else is named where there is nothing, and a deduction that ends says when', () => {
    expect(yes(typed(['now', '2026-01-01', '2026-01-01']), '2027-01-01')).toEqual({ until: null, others: [] });
    expect(yes([], '2026-12-01', { lastDay: parseDay('2026-12-31') })).toEqual({ until: '2026-12-31', others: [] });
  });
});
