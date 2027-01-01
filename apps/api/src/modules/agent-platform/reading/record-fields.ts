import { LINE_FIELDS } from '@/common/config/module-fields';
import type { ModuleKey } from '@/common/config/module-registry';

/**
 * A list draft builds the body of every record it creates when it runs. What the company's field settings ask of
 * those records is held on the draft, by kind of record, and added to each body here.
 */
export type HeldRecordFields = {
  /** Standard fields filled in at approval, by name. A line field goes on every line that has none. */
  values: Record<string, unknown>;
  /** Standard fields that differ from record to record (a new product's HSN code), by the draft line it comes from. */
  lines?: Record<string, Record<string, unknown>>;
  /** The values of the company's own fields, defaults included. */
  customFields?: Record<string, unknown>;
  /** Fields the company hides: not written. */
  hidden: string[];
};

export type RecordFields = Partial<Record<ModuleKey, HeldRecordFields>>;

export function withRecordFields<T extends object>(held: RecordFields | undefined, module: ModuleKey, body: T): T {
  const record = held?.[module];
  if (!record) return body;
  const lineKeys = LINE_FIELDS[module] ?? [];
  const next: Record<string, unknown> = { ...(body as unknown as Record<string, unknown>) };
  const lines = Array.isArray(next.items) ? (next.items as Array<Record<string, unknown>>).map((line) => ({ ...line })) : null;
  for (const [key, value] of Object.entries(record.values)) {
    if (lineKeys.includes(key)) for (const line of lines ?? []) line[key] ??= value;
    else next[key] ??= value;
  }
  for (const key of record.hidden) {
    if (lineKeys.includes(key)) for (const line of lines ?? []) delete line[key];
    else delete next[key];
  }
  if (lines) next.items = lines;
  if (record.customFields) next.customFields = record.customFields;
  return next as unknown as T;
}
