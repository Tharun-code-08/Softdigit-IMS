import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { z } from 'zod';
import type { Hidden } from '../access/hidden-fields';
import { COUNTED, DATASETS, isHidden, type ReportField, type ReportRecord, type Value } from './report-fields';

/** What a saved report is: names from the fixed lists, and nothing that is run as written. */
const name = z.string().regex(/^[a-z][a-z0-9_]{0,42}$/);
export const OPS = ['is', 'is_not', 'contains', 'at_least', 'at_most', 'empty', 'filled'] as const;
export const RANGES = ['all', 'today', 'this_week', 'this_month', 'last_month', 'last_90_days', 'this_year'] as const;
export const definitionSchema = z.strictObject({
  dataset: z.enum(DATASETS),
  /** Of a plain list. A summary (`group` set) has its own columns. */
  columns: z.array(name).max(12),
  filters: z.array(z.strictObject({ field: name, op: z.enum(OPS), value: z.string().trim().max(100).default('') })).max(8),
  period: z.strictObject({ field: name, range: z.enum(RANGES) }),
  group: name.nullable(),
  /** The second way of grouping, laid across the table. */
  across: name.nullable(),
  measure: z.strictObject({ how: z.enum(['count', 'sum', 'average']), of: name.nullable() }),
  chart: z.enum(['none', 'bar', 'line', 'pie']),
});
export type Definition = z.infer<typeof definitionSchema>;

export const MOST_GROUPS = 200;
export const MOST_ACROSS = 20;

export function readDefinition(input: unknown): Definition {
  const found = definitionSchema.safeParse(input);
  if (!found.success) throw new BadRequestException('This report is not complete');
  return found.data;
}

const hiddenError = () => new ForbiddenException({ code: 'FIELD_HIDDEN', message: 'This report counts or narrows by something your role does not see' });

/**
 * The fields the report uses, for this reader. A hidden column is left out; but a report that groups, narrows, adds up
 * or picks its days by a hidden field is refused whole, because its figures would tell the values.
 */
export function usable(definition: Definition, fields: ReportField[], hidden: Hidden): { columns: ReportField[]; find: (key: string) => ReportField } {
  const find = (key: string): ReportField => {
    if (isHidden(hidden, key)) throw hiddenError();
    const found = fields.find((one) => one.key === key);
    if (!found) throw new BadRequestException('This report uses a field that is not there, or is switched off');
    return found;
  };
  for (const filter of definition.filters) {
    const field = find(filter.field);
    if (filter.op === 'empty' || filter.op === 'filled') continue;
    if (!filter.value) throw new BadRequestException(`Give "${field.label}" a value to compare with`);
    if (filter.op === 'at_least' || filter.op === 'at_most') {
      if (field.kind === 'number' && !Number.isFinite(Number(filter.value))) throw new BadRequestException(`"${field.label}" is compared with a number`);
      if (field.kind === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(filter.value)) throw new BadRequestException(`"${field.label}" is compared with a date`);
      if (field.kind !== 'number' && field.kind !== 'date') throw new BadRequestException(`"${field.label}" cannot be compared as more or less`);
    }
  }
  if (definition.period.range !== 'all' && find(definition.period.field).kind !== 'date') throw new BadRequestException('Choose a date for the days');
  if (definition.group === null) {
    if (definition.across !== null || definition.measure.how !== 'count') throw new BadRequestException('Choose what to group by');
    const columns = definition.columns.filter((key) => !isHidden(hidden, key)).map(find);
    if (definition.columns.length === 0) throw new BadRequestException('Choose at least one column');
    if (columns.length === 0) throw hiddenError();
    return { columns, find };
  }
  for (const key of [definition.group, definition.across]) if (key !== null && !find(key).groups) throw new BadRequestException(`A report cannot be grouped by "${find(key).label}"`);
  if (definition.across === definition.group) throw new BadRequestException('Group by two different things');
  if (definition.measure.how !== 'count') {
    const figure = definition.measure.of === null ? null : find(definition.measure.of);
    if (figure?.kind !== 'number') throw new BadRequestException('Choose a figure to add up');
    if (figure.adds === false) throw new BadRequestException(`"${figure.label}" is of the lead, which stands here once for each of its deals. Add it up in a report about leads`);
  }
  return { columns: [], find };
}

const DAY = 86_400_000;
const iso = (time: number) => new Date(time).toISOString().slice(0, 10);

/** The first and last day of a range, in the company's calendar; `today` is `yyyy-mm-dd`. Null: every day. */
export function daysOf(range: Definition['period']['range'], today: string): { from: string; to: string } | null {
  if (range === 'all') return null;
  const now = Date.parse(today);
  const [year, month] = [Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1];
  if (range === 'today') return { from: today, to: today };
  // Monday to Sunday.
  if (range === 'this_week') return { from: iso(now - ((new Date(now).getUTCDay() + 6) % 7) * DAY), to: iso(now + ((7 - new Date(now).getUTCDay()) % 7) * DAY) };
  if (range === 'this_month') return { from: iso(Date.UTC(year, month, 1)), to: iso(Date.UTC(year, month + 1, 0)) };
  if (range === 'last_month') return { from: iso(Date.UTC(year, month - 1, 1)), to: iso(Date.UTC(year, month, 0)) };
  if (range === 'last_90_days') return { from: iso(now - 89 * DAY), to: today };
  return { from: `${year}-01-01`, to: `${year}-12-31` };
}

function fits(value: Value, filter: Definition['filters'][number], kind: ReportField['kind']): boolean {
  if (filter.op === 'empty') return value === null || value === '';
  if (filter.op === 'filled') return value !== null && value !== '';
  const text = String(value ?? '').toLowerCase();
  const wanted = filter.value.toLowerCase();
  if (filter.op === 'is') return kind === 'number' ? value !== null && Number(value) === Number(filter.value) : text === wanted;
  if (filter.op === 'is_not') return kind === 'number' ? value === null || Number(value) !== Number(filter.value) : text !== wanted;
  if (filter.op === 'contains') return text.includes(wanted);
  if (value === null || value === '') return false;
  const [a, b] = kind === 'number' ? [Number(value), Number(filter.value)] : [String(value), filter.value];
  return filter.op === 'at_least' ? a >= b : a <= b;
}

export type Column = { key: string; label: string; kind: ReportField['kind'] };
export type Table = { columns: Column[]; rows: Value[][]; total: Value[] | null };

const NONE = '(none)';
/** What a record is grouped under: a date by its month. */
const under = (value: Value, kind: ReportField['kind']) => (value === null || value === '' ? NONE : kind === 'date' ? String(value).slice(0, 7) : String(value));

function measured(records: ReportRecord[], measure: Definition['measure']): number | null {
  if (measure.how === 'count') return records.length;
  const values = records.map((one) => one[measure.of!]).filter((value): value is number => typeof value === 'number');
  if (values.length === 0) return measure.how === 'sum' ? 0 : null;
  // In hundredths, so that money adds up exactly.
  const sum = values.reduce((total, value) => total + Math.round(value * 100), 0);
  return Math.round(measure.how === 'sum' ? sum : sum / values.length) / 100;
}

/** The report's table, from records that are already the reader's own. */
export function tabulate(definition: Definition, records: ReportRecord[], fields: ReportField[], hidden: Hidden, today: string): Table {
  const { columns, find } = usable(definition, fields, hidden);
  const days = daysOf(definition.period.range, today);
  const chosen = records.filter(
    (one) =>
      (!days || (typeof one[definition.period.field] === 'string' && (one[definition.period.field] as string) >= days.from && (one[definition.period.field] as string) <= days.to)) &&
      definition.filters.every((filter) => fits(one[filter.field] ?? null, filter, find(filter.field).kind)),
  );
  if (definition.group === null) {
    return { columns: columns.map(({ key, label, kind }) => ({ key, label, kind })), rows: chosen.map((one) => columns.map((column) => one[column.key] ?? null)), total: null };
  }
  const group = find(definition.group);
  const across = definition.across === null ? null : find(definition.across);
  const by = (list: ReportRecord[], field: ReportField) => {
    const out = new Map<string, ReportRecord[]>();
    for (const one of list) {
      const key = under(one[field.key] ?? null, field.kind);
      const held = out.get(key);
      if (held) held.push(one);
      else out.set(key, [one]);
    }
    return out;
  };
  const groups = by(chosen, group);
  const spread = across ? [...by(chosen, across).keys()].sort((a, b) => a.localeCompare(b)) : [];
  if (groups.size > MOST_GROUPS || spread.length > MOST_ACROSS) throw new BadRequestException('There are too many different values to compare. Narrow the report first.');
  const label = definition.measure.how === 'count' ? COUNTED[definition.dataset] : `${definition.measure.how === 'sum' ? 'Total' : 'Average'} ${find(definition.measure.of!).label.toLowerCase()}`;
  const cells = (list: ReportRecord[]): Value[] => {
    if (!across) return [measured(list, definition.measure)];
    const parts = by(list, across);
    return [...spread.map((key) => measured(parts.get(key) ?? [], definition.measure)), measured(list, definition.measure)];
  };
  const rows = [...groups].map(([key, list]) => [key, ...cells(list)] as Value[]);
  // Months in their order; anything else with the largest first.
  rows.sort((a, b) => (group.kind === 'date' ? String(a[0]).localeCompare(String(b[0])) : Number(b.at(-1) ?? 0) - Number(a.at(-1) ?? 0) || String(a[0]).localeCompare(String(b[0]))));
  const heads: Column[] = across ? [...spread.map((key) => ({ key: `v:${key}`, label: key, kind: 'number' as const })), { key: 'all', label: 'All', kind: 'number' as const }] : [{ key: 'measure', label, kind: 'number' as const }];
  return {
    columns: [{ key: group.key, label: group.label, kind: 'text' }, ...heads],
    rows,
    total: ['All', ...cells(chosen)],
  };
}
