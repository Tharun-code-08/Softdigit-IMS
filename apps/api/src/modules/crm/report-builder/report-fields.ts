import { CrmStageKind } from '@prisma/client';
import { calendarDateIn, toDateOnly } from '../../../common/utils/business-date';
import type { Hidden } from '../access/hidden-fields';
import { calculated } from '../leads/calculated';
import { REF_TYPES, type Ref } from '../leads/field-refs';
import type { CrmSetup } from '../setup/crm-setup.schema';

/**
 * The only things a report can be made of. A report names fields from these lists and nothing else: nobody writes a
 * query of their own, and a field that is hidden from the reader is not in their list.
 */
export type FieldKind = 'text' | 'number' | 'date' | 'choice';
export type ReportField = { key: string; label: string; kind: FieldKind; groups: boolean };
export type Value = string | number | null;
export type ReportRecord = Record<string, Value>;
export const DATASETS = ['leads', 'deals'] as const;
export type Dataset = (typeof DATASETS)[number];

/** A company's own field has its key with `f_` before it, so it never stands for one of the CRM's. */
export const OWN = 'f_';

const field = (key: string, label: string, kind: FieldKind, groups = kind !== 'number'): ReportField => ({ key, label, kind, groups });
const LEAD_FIELDS: ReportField[] = [
  field('name', 'Name', 'text', false), field('company', 'Company', 'text'), field('phone', 'Phone', 'text', false), field('email', 'Email', 'text', false), field('city', 'City', 'text'),
  field('need', 'Needs', 'text', false), field('product_group', 'Product group', 'choice'), field('quantity', 'Quantity', 'text', false), field('budget', 'Budget', 'number'), field('needed_by', 'Needed by', 'date'),
  field('status', 'Status', 'choice'), field('temperature', 'Temperature', 'choice'), field('source', 'Source', 'choice'), field('owner', 'Owner', 'choice'), field('shop', 'Shop', 'choice'),
  field('added', 'Added', 'date'), field('converted', 'Became a customer', 'date'), field('follow_up', 'Next follow-up', 'date'),
];
const DEAL_FIELDS: ReportField[] = [
  field('title', 'Deal', 'text', false), field('name', 'Person', 'text', false), field('company', 'Company', 'text'), field('value', 'Worth', 'number'), field('chance', 'Chance %', 'number'),
  field('expected', 'Expected', 'date'), field('pipeline', 'Pipeline', 'choice'), field('stage', 'Stage', 'choice'), field('state', 'Open, won or lost', 'choice'), field('lost_reason', 'Why lost', 'choice'),
  field('owner', 'Owner', 'choice'), field('shop', 'Shop', 'choice'), field('added', 'Added', 'date'), field('closed', 'Closed', 'date'),
];

/** The fields of a report's records, as this reader has them. */
export function reportFields(setup: Pick<CrmSetup, 'fields'>, dataset: Dataset, hidden: Hidden): ReportField[] {
  if (dataset === 'deals') return DEAL_FIELDS;
  const own = setup.fields.filter((one) => one.active).map((one) => {
    const kind: FieldKind = one.type === 'number' || one.type === 'money' || one.type === 'calculated' ? 'number' : one.type === 'date' ? 'date' : one.type === 'choice' || one.type === 'yes_no' || one.type === 'person' || one.type === 'product' ? 'choice' : 'text';
    return { ...field(`${OWN}${one.key}`, one.label, kind, kind === 'choice' || kind === 'date'), own: one.key };
  });
  // Of the CRM's own fields only the budget can be hidden; a company's field may well share a name with another of them.
  return [...LEAD_FIELDS.filter((one) => !isHidden(hidden, one.key)), ...own.filter((one) => !hidden.has(one.own)).map(({ own: _own, ...one }) => one)];
}

/** Whether a name in a report stands for something this reader must not see. */
export const isHidden = (hidden: Hidden, key: string): boolean => (key.startsWith(OWN) ? hidden.has(key.slice(OWN.length)) : key === 'budget' && hidden.has(key));

const dayIn = (instant: Date | null, timeZone: string) => (instant ? toDateOnly(calendarDateIn(instant, timeZone)).toISOString().slice(0, 10) : null);
const dateOnly = (date: Date | null) => date?.toISOString().slice(0, 10) ?? null;
const who = (person: { name: string | null; email: string } | null) => (person ? person.name || person.email : null);
const named = (list: { key: string; name: string }[], key: string | null) => (key ? (list.find((one) => one.key === key)?.name ?? key) : null);
const HEAT: Readonly<Record<string, string>> = { HOT: 'Hot', WARM: 'Warm', COLD: 'Cold' };
const STATE: Readonly<Record<CrmStageKind, string>> = { OPEN: 'Open', WON: 'Won', LOST: 'Lost' };

export type LeadSource = {
  need: string; productGroup: string | null; quantity: string | null; budget: unknown; neededBy: Date | null; answers: unknown; statusKey: string; temperature: string | null; sourceKey: string;
  createdAt: Date; convertedAt: Date | null; nextFollowUpAt: Date | null;
  contact: { name: string; phone: string | null; email: string | null; city: string | null; organisation: { name: string } | null };
  owner: { name: string | null; email: string } | null;
  shop: { shopName: string } | null;
};

/** One lead as a report reads it. A hidden value is never put in, so nothing later can show it. */
export function leadRecord(setup: CrmSetup, row: LeadSource, hidden: Hidden, refs: ReadonlyMap<string, Ref>, timeZone: string): ReportRecord {
  const out: ReportRecord = {
    name: row.contact.name, company: row.contact.organisation?.name ?? null, phone: row.contact.phone, email: row.contact.email, city: row.contact.city,
    need: row.need, product_group: row.productGroup, quantity: row.quantity, budget: hidden.has('budget') || row.budget === null ? null : Number(row.budget), needed_by: dateOnly(row.neededBy),
    status: named(setup.statuses, row.statusKey), temperature: row.temperature ? (HEAT[row.temperature] ?? row.temperature) : null, source: named(setup.sources, row.sourceKey), owner: who(row.owner), shop: row.shop?.shopName ?? null,
    added: dayIn(row.createdAt, timeZone), converted: dayIn(row.convertedAt, timeZone), follow_up: dayIn(row.nextFollowUpAt, timeZone),
  };
  const answers = (row.answers ?? {}) as Record<string, unknown>;
  const worked = calculated(setup, row, hidden);
  for (const own of setup.fields) {
    if (!own.active || hidden.has(own.key)) continue;
    const raw = own.type === 'calculated' ? worked[own.key] : answers[own.key];
    let value: Value = null;
    if (raw === null || raw === undefined || raw === '') value = null;
    else if ((REF_TYPES as readonly string[]).includes(own.type)) value = refs.get(String(raw))?.name ?? null;
    else if (typeof raw === 'boolean') value = raw ? 'Yes' : 'No';
    else if (own.type === 'number' || own.type === 'money' || own.type === 'calculated') value = Number.isFinite(Number(raw)) ? Number(raw) : null;
    else value = String(raw);
    out[`${OWN}${own.key}`] = value;
  }
  return out;
}

export type DealSource = {
  title: string; value: unknown; expectedOn: Date | null; pipelineKey: string; stageKey: string; stageKind: CrmStageKind; lostReason: string | null; createdAt: Date; closedAt: Date | null;
  contact: { name: string; organisation: { name: string } | null };
  owner: { name: string | null; email: string } | null;
  shop: { shopName: string } | null;
};

export function dealRecord(setup: CrmSetup, row: DealSource, timeZone: string): ReportRecord {
  const pipeline = setup.pipelines.find((one) => one.key === row.pipelineKey);
  const stage = pipeline?.stages.find((one) => one.key === row.stageKey);
  return {
    title: row.title, name: row.contact.name, company: row.contact.organisation?.name ?? null, value: row.value === null ? null : Number(row.value), chance: stage?.chance ?? null,
    expected: dateOnly(row.expectedOn), pipeline: pipeline?.name ?? row.pipelineKey, stage: stage?.name ?? row.stageKey, state: STATE[row.stageKind], lost_reason: named(setup.lostReasons, row.lostReason),
    owner: who(row.owner), shop: row.shop?.shopName ?? null, added: dayIn(row.createdAt, timeZone), closed: dayIn(row.closedAt, timeZone),
  };
}
