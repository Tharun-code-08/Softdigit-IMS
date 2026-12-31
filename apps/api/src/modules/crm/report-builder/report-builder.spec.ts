import { STARTER_SETUP, type CrmSetup } from '../setup/crm-setup.schema';
import { type Definition, daysOf, readDefinition, tabulate } from './report-definition';
import { dealRecord, leadRecord, type ReportRecord, reportFields } from './report-fields';
import { nextSend } from './report-schedule';

const NOTHING = new Set<string>();
const definition = (more: Partial<Definition> = {}): Definition => ({ dataset: 'leads', columns: ['name'], filters: [], period: { field: 'added', range: 'all' }, group: null, across: null, measure: { how: 'count', of: null }, chart: 'none', ...more });
const fields = reportFields(STARTER_SETUP, 'leads', NOTHING);
const records: ReportRecord[] = [
  { name: 'A', owner: 'Priya', status: 'New', budget: 0.1, added: '2026-11-30' },
  { name: 'B', owner: 'Priya', status: 'Lost', budget: 0.2, added: '2026-12-01' },
  { name: 'C', owner: 'Arun', status: 'New', budget: null, added: '2026-12-31' },
];
const table = (more: Partial<Definition>, today = '2026-12-15') => tabulate(definition(more), records, fields, NOTHING, today);

describe('a report worked out', () => {
  it('lists the columns of the chosen days', () => {
    expect(table({ period: { field: 'added', range: 'this_month' } }).rows).toEqual([['B'], ['C']]);
    expect(table({ period: { field: 'added', range: 'last_month' } }).rows).toEqual([['A']]);
  });

  it('adds money up exactly, and averages only what is filled', () => {
    expect(table({ group: 'owner', measure: { how: 'sum', of: 'budget' } })).toMatchObject({ rows: [['Priya', 0.3], ['Arun', 0]], total: ['All', 0.3] });
    expect(table({ group: 'owner', measure: { how: 'average', of: 'budget' } }).rows).toEqual([['Priya', 0.15], ['Arun', null]]);
  });

  it('lays a second group across, and puts months in their order', () => {
    const worked = table({ group: 'added', across: 'status' });
    expect(worked.columns.map((column) => column.label)).toEqual(['Added', 'Lost', 'New', 'All']);
    expect(worked.rows).toEqual([['2026-11', 0, 1, 1], ['2026-12', 1, 1, 2]]);
    expect(worked.total).toEqual(['All', 1, 2, 3]);
  });

  it('refuses what is not in the lists', () => {
    expect(() => readDefinition({ ...definition(), sql: 'x' })).toThrow(/not complete/);
    expect(() => table({ columns: ['password'] })).toThrow(/not there/);
    expect(() => table({ group: 'name' })).toThrow(/cannot be grouped/);
    expect(() => table({ across: 'status' })).toThrow(/what to group by/);
    expect(() => table({ filters: [{ field: 'name', op: 'at_least', value: '1' }] })).toThrow(/cannot be compared/);
  });

  it('refuses the whole report when a hidden field would show through a figure, and drops a hidden column', () => {
    const hidden = new Set(['budget']);
    const mine = reportFields(STARTER_SETUP, 'leads', hidden);
    expect(mine.map((one) => one.key)).not.toContain('budget');
    expect(tabulate(definition({ columns: ['name', 'budget'] }), records, mine, hidden, '2026-12-15').columns.map((one) => one.key)).toEqual(['name']);
    for (const more of [{ group: 'owner', measure: { how: 'sum' as const, of: 'budget' } }, { filters: [{ field: 'budget', op: 'filled' as const, value: '' }] }, { columns: ['budget'] }]) {
      expect(() => tabulate(definition(more), records, mine, hidden, '2026-12-15')).toThrow(/does not see/);
    }
  });

  it('knows the days of a range, across a new year', () => {
    expect(daysOf('this_week', '2027-01-01')).toEqual({ from: '2026-12-28', to: '2027-01-03' });
    expect(daysOf('this_week', '2027-01-03')).toEqual({ from: '2026-12-28', to: '2027-01-03' });
    expect(daysOf('last_month', '2027-01-10')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(daysOf('last_90_days', '2027-01-01')).toEqual({ from: '2026-10-04', to: '2027-01-01' });
    expect(daysOf('all', '2027-01-01')).toBeNull();
  });
});

describe('the records of a report', () => {
  const setup: CrmSetup = { ...STARTER_SETUP, fields: [{ key: 'seats', label: 'Seats', type: 'number', choices: [], active: true }, { key: 'note', label: 'Note', type: 'text', choices: [], active: true }] };
  const lead = {
    need: 'chairs', productGroup: null, quantity: null, budget: '5.50', neededBy: null, answers: { seats: '12', note: 'kept back' }, statusKey: 'new', temperature: 'HOT', sourceKey: 'walk_in',
    createdAt: new Date('2026-12-31T20:00:00Z'), convertedAt: null, nextFollowUpAt: null, contact: { name: 'Ravi', phone: null, email: null, city: null, organisation: null }, owner: null, shop: null,
  };

  it('counts a day in the company\'s time and never takes a hidden value along', () => {
    const record = leadRecord(setup, lead, new Set(['budget', 'note']), new Map(), 'Asia/Kolkata');
    expect(record).toMatchObject({ name: 'Ravi', budget: null, added: '2027-01-01', temperature: 'Hot', f_seats: 12 });
    expect(JSON.stringify(record)).not.toMatch(/kept back|5\.5/);
  });

  it('reads a deal by the names of its setup', () => {
    const pipeline = STARTER_SETUP.pipelines[0]!;
    const stage = pipeline.stages[0]!;
    const record = dealRecord(STARTER_SETUP, { title: 'Order', value: '7000.00', expectedOn: new Date('2027-01-05'), pipelineKey: pipeline.key, stageKey: stage.key, stageKind: 'OPEN', lostReason: null, createdAt: new Date('2027-01-01T04:00:00Z'), closedAt: null, contact: { name: 'Ravi', organisation: { name: 'Ravi Traders' } }, owner: { name: null, email: 'a@b.test' }, shop: { shopName: 'Main' } }, 'Asia/Kolkata');
    expect(record).toMatchObject({ title: 'Order', value: 7000, stage: stage.name, pipeline: pipeline.name, state: 'Open', expected: '2027-01-05', company: 'Ravi Traders', owner: 'a@b.test' });
  });
});

describe('when a report is sent next', () => {
  const at = (every: 'day' | 'week' | 'month', after: string) => nextSend({ every, hour: 9, weekday: 1, monthDay: 28 }, new Date(after), 'Asia/Kolkata').toISOString();

  it('takes the next time in the company\'s own clock', () => {
    expect(at('day', '2027-01-01T02:00:00Z')).toBe('2027-01-01T03:30:00.000Z');
    expect(at('day', '2027-01-01T03:30:00Z')).toBe('2027-01-02T03:30:00.000Z');
    expect(at('week', '2027-01-01T00:00:00Z')).toBe('2027-01-04T03:30:00.000Z');
    expect(at('month', '2027-01-29T00:00:00Z')).toBe('2027-02-28T03:30:00.000Z');
  });
});
