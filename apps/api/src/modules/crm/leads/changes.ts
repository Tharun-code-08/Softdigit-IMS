/** One field that got another value, as the history tells it. */
export type Change = { field: string; from: Said; to: Said };
type Said = string | number | boolean | null;

const MOST = 200;

/** A value as it can be read later: a day without its time, a long text cut, an id as the name it had. */
export function said(value: unknown, names?: ReadonlyMap<string, { name: string }>): Said {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  // Also a Decimal, which writes itself.
  const text = names?.get(String(value))?.name ?? String(value);
  return text.length > MOST ? `${text.slice(0, MOST - 1)}…` : text;
}

/** The fields of `after` that differ from what was there. Two amounts are the same whatever they are written as. */
export function changesOf(before: Record<string, unknown>, after: Record<string, unknown>, names?: ReadonlyMap<string, { name: string }>): Change[] {
  return Object.entries(after).flatMap(([field, value]) => {
    const [from, to] = [said(before[field], names), said(value, names)];
    return from === to || (from !== null && to !== null && typeof to === 'number' && Number(from) === to) ? [] : [{ field, from, to }];
  });
}
