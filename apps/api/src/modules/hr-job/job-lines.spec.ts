import { parseDay } from '../payroll/pay-lines';
import { changeDays, factsOn, firstLines, moved, newCircle, newIn, withChange, withoutAfter, withoutDay, type JobChange, type JobRecord, type Lines, type ManagerLine } from './job-lines';

const TODAY = parseDay('2026-12-24');
const RECORD: JobRecord = { shopId: 'main', departmentId: 'sales', designation: 'Cashier', reportsToId: 'ravi', employmentType: 'FULL_TIME' };
const change = (lines: Lines, from: string, what: JobChange) => withChange(lines, parseDay(from), what, { reason: 'Because', enteredById: 'meena', enteredAt: TODAY });
/** "from: department designation shop" of every day on which something starts, oldest first. */
const short = (lines: Lines) => [null, ...changeDays(lines)].map((day) => {
  const { departmentId, designation, shopId } = factsOn(lines, day ?? parseDay('2000-01-01'));
  return `${day?.toISOString().slice(0, 10) ?? 'first'}: ${departmentId} ${designation} ${shopId}`;
});

describe('job lines', () => {
  const priya = change(firstLines(RECORD), '2027-02-01', { departmentId: 'accounts' });
  const senior = change(priya, '2027-01-15', { designation: 'Senior cashier' });

  it('carries a change into later lines that did not change the field themselves', () => {
    expect(short(senior)).toEqual(['first: sales Cashier main', '2027-01-15: sales Senior cashier main', '2027-02-01: accounts Senior cashier main']);
  });

  it('puts a second change of the same day into the same entry, shop included', () => {
    const twice = change(senior, '2027-01-15', { shopId: 'second' });
    expect(short(twice)).toEqual(['first: sales Cashier main', '2027-01-15: sales Senior cashier second', '2027-02-01: accounts Senior cashier second']);
    expect(short(withoutDay(twice, parseDay('2027-02-01')))).toEqual(['first: sales Cashier main', '2027-01-15: sales Senior cashier second']);
    expect(short(change(twice, '2027-01-15', { designation: 'Head cashier', employmentType: 'PART_TIME' }))[1]).toBe('2027-01-15: sales Head cashier second');
  });

  it('takes what was carried back with the change', () => {
    expect(short(withoutDay(change(senior, '2027-01-15', { shopId: 'second' }), parseDay('2027-01-15')))).toEqual(['first: sales Cashier main', '2027-02-01: accounts Cashier main']);
  });

  it('keeps a line that HR entered, also while it says the same as the one before', () => {
    const same = change(priya, '2027-01-15', { departmentId: 'accounts' });
    expect(short(same)).toEqual(['first: sales Cashier main', '2027-01-15: accounts Cashier main', '2027-02-01: accounts Cashier main']);
    expect(short(withoutDay(same, parseDay('2027-01-15')))).toEqual(['first: sales Cashier main', '2027-02-01: accounts Cashier main']);
  });

  it('names only what is new on the first day', () => {
    expect(newIn(priya, parseDay('2027-01-15'), { departmentId: 'sales', designation: 'Senior cashier', legalGroup: undefined, apprentice: false })).toEqual({ designation: 'Senior cashier' });
    expect(newIn(priya, parseDay('2027-02-15'), { departmentId: 'accounts', shopId: 'main' })).toEqual({});
    expect(newIn(firstLines({ ...RECORD, designation: '' }), TODAY, { designation: null })).toEqual({});
  });

  it('takes back what starts after a last day', () => {
    expect(short(withoutAfter(change(priya, '2027-01-15', { shopId: 'second' }), parseDay('2027-01-15')))).toEqual(['first: sales Cashier main', '2027-01-15: sales Cashier second']);
  });
});

describe('another joining day', () => {
  const arun = change(change(firstLines(RECORD), '2027-01-15', { departmentId: 'accounts' }), '2027-01-20', { designation: 'Senior cashier', shopId: 'second' });
  const joins = (from: string | null, to: string | null) => short(moved(arun, from ? parseDay(from) : null, to ? parseDay(to) : null, TODAY));

  it('takes the change of the old day along, later and earlier', () => {
    expect(joins('2027-01-15', '2027-01-10')).toEqual(['first: sales Cashier main', '2027-01-10: accounts Cashier main', '2027-01-20: accounts Senior cashier second']);
    expect(joins('2027-01-15', '2027-01-18')).toEqual(['first: sales Cashier main', '2027-01-18: accounts Cashier main', '2027-01-20: accounts Senior cashier second']);
  });

  it('leaves everything where it would meet or pass another change, so a wrong day can be put right', () => {
    for (const to of ['2027-01-20', '2027-01-25']) expect(joins('2027-01-15', to)).toEqual(short(arun));
    const there = moved(arun, parseDay('2027-01-15'), parseDay('2027-01-18'), TODAY);
    expect(short(moved(there, parseDay('2027-01-18'), parseDay('2027-01-15'), TODAY))).toEqual(short(arun));
  });

  it('starts today when a coming day is cleared, and leaves the rest', () => {
    expect(joins('2027-01-15', null)).toEqual(['first: sales Cashier main', '2026-12-24: accounts Cashier main', '2027-01-20: accounts Senior cashier second']);
    expect(joins('2024-01-01', null)).toEqual(short(arun));
    expect(joins(null, '2027-01-15')).toEqual(short(arun));
    expect(joins('2027-01-15', '2027-01-15')).toEqual(short(arun));
  });
});

describe('circles of managers', () => {
  const from = (day: string | null, reportsToId: string | null): ManagerLine => ({ validFrom: day ? parseDay(day) : null, reportsToId });
  const everybody = new Map([['ravi', [from(null, 'meena')]], ['meena', [from(null, null), from('2027-02-01', 'priya')]], ['priya', [from(null, null)]]]);
  const circle = (after: ManagerLine[], before = [from(null, null)]) => newCircle(everybody, 'priya', before, after, TODAY);

  it('finds one that starts on the first day, or later through somebody else', () => {
    expect(newCircle(new Map([['ravi', [from(null, 'priya')]]]), 'priya', [from(null, null)], [from(null, null), from('2026-12-24', 'ravi')], TODAY)).toEqual(['priya', 'ravi']);
    expect(circle([from(null, null), from('2026-12-24', 'ravi')])).toEqual(['priya', 'ravi', 'meena']);
    expect(circle([from(null, null), from('2026-12-24', 'ravi'), from('2027-02-01', null)])).toBeNull();
  });

  it('finds another circle than the one that was there', () => {
    const both = new Map([['ravi', [from(null, 'priya')]], ['meena', [from(null, 'priya')]]]);
    expect(newCircle(both, 'priya', [from(null, 'ravi')], [from(null, 'ravi'), from('2027-01-15', 'meena')], TODAY)).toEqual(['priya', 'meena']);
  });

  it('leaves one that was there before, and does not run round one of other people', () => {
    expect(circle([from(null, 'ravi')], [from(null, 'ravi')])).toBeNull();
    const others = new Map([['ravi', [from(null, 'meena')]], ['meena', [from(null, 'ravi')]]]);
    expect(newCircle(others, 'priya', [from(null, null)], [from(null, 'ravi')], TODAY)).toBeNull();
  });
});
