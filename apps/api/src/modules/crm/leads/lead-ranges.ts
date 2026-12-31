import { BadRequestException, ForbiddenException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { calendarDateIn, startOfDayIn, toDateOnly } from '../../../common/utils/business-date';
import type { Hidden } from '../access/hidden-fields';
import type { CrmSetup } from '../setup/crm-setup.schema';
import { calculated } from './calculated';

/** What the list can be sorted by and narrowed to a range of: a lead's own figures and dates, and the company's. */
export type Ranged = { key: string; kind: 'number' | 'date'; worked?: boolean };
export type RangedLead = { id: string; budget: unknown; neededBy: Date | null; createdAt: Date; answers: unknown };

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const BUILT_IN: Ranged[] = [{ key: 'budget', kind: 'number' }, { key: 'needed_by', kind: 'date' }, { key: 'created', kind: 'date' }];

/** The field asked about. A hidden one is refused: the order of a list, or which leads are in it, would tell its values. */
export function rangedField(setup: Pick<CrmSetup, 'fields'>, hidden: Hidden, key: string): Ranged {
  if (hidden.has(key)) throw new ForbiddenException({ code: 'FIELD_HIDDEN', message: 'Your role cannot sort or filter by this field' });
  const own = setup.fields.find((one) => one.key === key && one.active && ['number', 'money', 'date', 'calculated'].includes(one.type));
  const found = BUILT_IN.find((one) => one.key === key) ?? (own ? { key, kind: own.type === 'date' ? ('date' as const) : ('number' as const), worked: own.type === 'calculated' } : undefined);
  if (!found) throw new BadRequestException(`The list cannot be sorted or filtered by "${key.slice(0, 40)}"`);
  return found;
}

/** One lead's value, in the field's kind. Empty, or an old answer that is not of that kind, is null. */
export function rangedValue(setup: Pick<CrmSetup, 'fields'>, lead: RangedLead, field: Ranged, timeZone: string, hidden: Hidden): number | string | null {
  if (field.key === 'needed_by') return lead.neededBy?.toISOString().slice(0, 10) ?? null;
  if (field.key === 'created') return toDateOnly(calendarDateIn(lead.createdAt, timeZone)).toISOString().slice(0, 10);
  const answers = (lead.answers ?? {}) as Record<string, unknown>;
  const raw = field.key === 'budget' ? lead.budget : (calculated(setup, lead, hidden)[field.key] ?? answers[field.key]);
  if (raw === null || raw === undefined || raw === '' || typeof raw === 'boolean') return null;
  if (field.kind === 'date') return typeof raw === 'string' && DAY.test(raw) ? raw : null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

/** An end of a range as typed, in the field's kind; undefined when not given. */
export function rangeEnd(field: Ranged, raw: string | undefined): number | string | undefined {
  const text = raw?.trim();
  if (!text) return undefined;
  if (field.kind === 'date') {
    if (!DAY.test(text) || Number.isNaN(Date.parse(text))) throw new BadRequestException('Choose a date');
    return text;
  }
  const value = Number(text);
  if (!Number.isFinite(value)) throw new BadRequestException('Type a number');
  return value;
}

/** Worked-out values exist in no column, so they are compared here; more leads than this are not. */
export const MOST_WORKED = 20_000;

/** The order the database can give by itself: of a lead's own figures and days. Null for a company's field. */
export function columnOrder(field: Ranged, order: 'asc' | 'desc'): Prisma.CrmLeadOrderByWithRelationInput[] | null {
  const first: Prisma.CrmLeadOrderByWithRelationInput | null =
    field.key === 'budget' ? { budget: { sort: order, nulls: 'last' } } : field.key === 'needed_by' ? { neededBy: { sort: order, nulls: 'last' } } : field.key === 'created' ? { createdAt: order } : null;
  return first ? [first, { createdAt: 'desc' }, { id: 'asc' }] : null;
}

/** A range of a column or of a stored answer, as the database is asked for it. Numbers are compared as numbers there. */
export function storedRange(field: Ranged, min: number | string | undefined, max: number | string | undefined, timeZone: string): Prisma.CrmLeadWhereInput {
  if (field.key === 'budget') return { budget: { gte: min, lte: max } };
  if (field.key === 'needed_by') return { neededBy: { gte: min === undefined ? undefined : new Date(min), lte: max === undefined ? undefined : new Date(max) } };
  if (field.key === 'created') {
    const after = max === undefined ? undefined : new Date(Date.parse(String(max)) + 86_400_000).toISOString().slice(0, 10);
    return { createdAt: { gte: min === undefined ? undefined : startOfDayIn(String(min), timeZone), lt: after === undefined ? undefined : startOfDayIn(after, timeZone) } };
  }
  return { AND: [...(min === undefined ? [] : [{ answers: { path: [field.key], gte: min } }]), ...(max === undefined ? [] : [{ answers: { path: [field.key], lte: max } }])] };
}

export const within = (value: number | string | null, min: number | string | undefined, max: number | string | undefined) => value !== null && (min === undefined || value >= min) && (max === undefined || value <= max);

/** Numbers as numbers, days as days. A lead without the value comes last, whichever way the list runs. */
export function inOrder<T extends { id: string; createdAt: Date; value: number | string | null }>(rows: T[], order: 'asc' | 'desc'): T[] {
  const turn = order === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    if (a.value === null || b.value === null) {
      if (a.value !== b.value) return a.value === null ? 1 : -1;
    } else if (a.value !== b.value) return a.value < b.value ? -turn : turn;
    return b.createdAt.getTime() - a.createdAt.getTime() || a.id.localeCompare(b.id);
  });
}
