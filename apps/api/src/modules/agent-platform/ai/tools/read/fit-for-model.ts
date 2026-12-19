/**
 * The orchestrator cuts a tool result at 6,000 characters, in the middle of the JSON. For a long report that hands the model
 * half a row and no total, and it fills the gap. This fits a result inside a budget first: figures that are not lists
 * (summaries, totals) stay whole and come first; each list keeps as many whole rows as fit and says how many were left
 * out, so the model can say "top 12 of 48" instead of presenting a cut list as the whole.
 */

/** Leaves room under the orchestrator's 6,000-character cut. */
export const MODEL_RESULT_BUDGET = 5_200;

const plain = (_key: string, v: unknown) => (typeof v === 'bigint' ? Number(v) : v);

/** Decimals, dates and bigints as plain JSON, so sizes are measured on what the model will see. */
function toPlain(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value ?? null, plain)) as unknown;
}

const size = (value: unknown) => JSON.stringify(value).length;

function fitRows(rows: unknown[], budget: number): { rows: unknown[]; total: number; omitted: number } {
  const kept: unknown[] = [];
  let used = 2;
  for (const row of rows) {
    const next = size(row) + 1;
    if (kept.length > 0 && used + next > budget) break;
    // One row bigger than the whole budget is still better than none, but only the first.
    if (kept.length === 0 && next > budget) {
      kept.push(row);
      break;
    }
    kept.push(row);
    used += next;
  }
  return { rows: kept, total: rows.length, omitted: rows.length - kept.length };
}

export function fitForModel(value: unknown, budget = MODEL_RESULT_BUDGET): unknown {
  const data = toPlain(value);

  if (Array.isArray(data)) {
    const { rows, total, omitted } = fitRows(data, budget - 80);
    return { total, shown: rows.length, ...(omitted ? { omitted, note: `Only the first ${rows.length} of ${total} rows are shown.` } : {}), rows };
  }

  if (data && typeof data === 'object') {
    const entries = Object.entries(data as Record<string, unknown>);
    const lists = entries.filter(([, v]) => Array.isArray(v) && size(v) > 0);
    const rest = Object.fromEntries(entries.filter(([k]) => !lists.some(([name]) => name === k)));
    const left = Math.max(budget - size(rest) - 120 * lists.length, 400);
    const out: Record<string, unknown> = { ...rest };
    const notes: string[] = [];
    for (const [key, list] of lists) {
      const { rows, total, omitted } = fitRows(list as unknown[], Math.floor(left / lists.length));
      out[key] = rows;
      if (omitted) {
        out[`${key}Total`] = total;
        notes.push(`${key}: only the first ${rows.length} of ${total} are shown`);
      }
    }
    if (notes.length) out.note = `${notes.join('; ')}. Do not present this as the whole list.`;
    return out;
  }

  return data;
}
