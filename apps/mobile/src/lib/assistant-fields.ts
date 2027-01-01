/**
 * The company's own required fields on a draft. When an approval is refused for want of them, the server names each
 * one; the phone asks for them on the card and sends every value again with the next approval, because nothing is kept
 * on the server until the whole set is there. No React Native imports: tested in assistant-fields.test.ts.
 */
import { isValidDateString } from '@/lib/local-date';

/** One missing field, as the server names it. */
export type MissingField = {
  module: string;
  /** The kind of record it belongs to, in the server's words. */
  record: string;
  key: string;
  label: string;
  type: string;
  options?: { value: string; label: string }[];
  /** Why a value that was sent was refused. */
  message?: string;
  /** How many new records get the value. */
  records: number;
  /** On a list draft, a value asked for one line. */
  line?: number;
  lineName?: string;
};

export type FieldAnswer = string | boolean | string[];

export type HeldField = { field: MissingField; value?: FieldAnswer };

export const fieldKey = (field: Pick<MissingField, 'module' | 'key' | 'line'>): string => `${field.module}|${field.key}|${field.line ?? ''}`;

/** A field whose value is another record is filled in on the website. */
export const isReferenceField = (field: Pick<MissingField, 'type'>): boolean => field.type === 'reference';

/**
 * The server's latest list put together with what was answered before: a value already given stays, and a field that
 * was not named again is still sent with the next approval.
 */
export function mergeMissing(held: HeldField[], missing: MissingField[]): HeldField[] {
  const latest = new Map(missing.map((field) => [fieldKey(field), field]));
  const merged = held.map((entry) => {
    const field = latest.get(fieldKey(entry.field));
    if (field) {
      latest.delete(fieldKey(field));
      return { ...entry, field };
    }
    // Not named again: what was wrong with it before is no longer said.
    const { message: _old, ...rest } = entry.field;
    return { ...entry, field: rest };
  });
  return [...merged, ...[...latest.values()].map((field) => ({ field }))];
}

/** What of a list draft decides which new records approving it makes. */
export type ListFacts = {
  lines: readonly { index: number; isNew: boolean; removed: boolean }[];
  supplier: string | null;
  supplierOnFile?: boolean;
  customer: string | null;
  customerOnFile?: boolean;
};

/** Whether the list as it stands still makes the record a field was asked for. */
function stillMade({ module, line }: MissingField, list: ListFacts): boolean {
  if (module === 'products') return list.lines.some((l) => l.isNew && !l.removed && (line === undefined || l.index === line));
  if (module === 'suppliers') return !list.supplierOnFile;
  if (module === 'customers') return !list.customerOnFile;
  return line === undefined || list.lines.some((l) => l.index === line && !l.removed);
}

/** The held fields the list still asks for: none for a line left out or no longer new, or for a party already on file. */
export function stillAsked(held: HeldField[], list: ListFacts): HeldField[] {
  const left = held.filter((entry) => stillMade(entry.field, list));
  return left.length === held.length ? held : left;
}

/**
 * What of the held answers stands after the list was changed here. A question with no answer is let go, as the server
 * names it again on the next approval if it still applies; so are the answers for a party that changed.
 */
export function afterListEdit(held: HeldField[], before: ListFacts, after: ListFacts): HeldField[] {
  const changed: Record<string, boolean> = { suppliers: before.supplier !== after.supplier, customers: before.customer !== after.customer };
  return stillAsked(held, after).filter((entry) => fieldValue(entry) !== undefined && !changed[entry.field.module]);
}

/** The value in the shape the server takes, or undefined when it is not a usable answer yet. */
export function fieldValue(entry: HeldField): unknown {
  const { field, value } = entry;
  if (field.type === 'boolean') return typeof value === 'boolean' ? value : undefined;
  if (field.type === 'multiselect') return Array.isArray(value) && value.length ? value : undefined;
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  if (!text) return undefined;
  if (field.type === 'number') {
    const n = Number(text.replace(/,/g, ''));
    return Number.isFinite(n) ? n : undefined;
  }
  if (field.type === 'date') return isValidDateString(text) ? text : undefined;
  return text;
}

/** What is wrong with an answer, in plain words, or null. */
export function fieldProblem(entry: HeldField): string | null {
  if (isReferenceField(entry.field)) return 'This one is filled in on the website.';
  if (fieldValue(entry) !== undefined) return null;
  if (typeof entry.value === 'string' && entry.value.trim()) return entry.field.type === 'date' ? 'Choose a date.' : 'Enter a number.';
  return null;
}

/** Approve is offered only when every field asked for has a usable answer. */
export const fieldsReady = (held: HeldField[]): boolean => held.every((entry) => !isReferenceField(entry.field) && fieldValue(entry) !== undefined);

/** What goes with an approval: every answer, per line where the server asked per line. Undefined when there is none. */
export function fieldValuesBody(held: HeldField[]): { fieldValues: Record<string, Record<string, unknown>> } | undefined {
  const fieldValues: Record<string, Record<string, unknown>> = {};
  for (const entry of held) {
    const value = fieldValue(entry);
    if (value === undefined) continue;
    const { module, key, line } = entry.field;
    const own = (fieldValues[module] ??= {});
    if (line === undefined) own[key] = value;
    else own[key] = { ...((own[key] as Record<string, unknown> | undefined) ?? {}), [String(line)]: value };
  }
  return Object.keys(fieldValues).length ? { fieldValues } : undefined;
}
