import type { SafePostDeps } from '@/common/net/safe-egress';
import type { GoogleSheetsAccess, SheetCell } from './google-sheets-api';

/**
 * Test kit for the Google Sheets adapter (#195): an in-memory spreadsheet behind fake DNS and HTTP,
 * answering the v4 calls the adapter makes as Google does, including refusing a write past a tab's
 * last row or column.
 *
 *   const google = fakeGoogleSheets({ Products: [['SKU', 'Name'], ['A-1', 'Pen']] });
 *   // … run an action with http: () => google.deps, access: google.access …
 *   expect(google.tab('Products')).toEqual([...]);
 */

export const SPREADSHEET_ID = '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789';
export const SERVICE_ACCOUNT = 'ims-sync@acme-books.iam.gserviceaccount.com';

type Tab = { sheetId: number; title: string; rows: SheetCell[][]; rowCount: number; columnCount: number };
export type SheetsRequest = { method: string; path: string; query: Record<string, string>; body: unknown; auth: string };

const columnNumber = (letters: string) => [...letters].reduce((n, c) => n * 26 + (c.charCodeAt(0) - 64), 0);

/** A range as the adapter writes it: 'Tab'!A1:T5, 'Tab'!A:A, 'Tab'!C7 or 'Tab'. 0-based and inclusive; null ends are open. */
function parseRange(range: string): { title: string; r1: number; c1: number; r2: number | null; c2: number | null } {
  const m = /^'((?:[^']|'')+)'(?:!([A-Z]+)(\d+)?(?::([A-Z]+)(\d+)?)?)?$/.exec(range);
  if (!m) throw new Error(`fake sheets: cannot read range ${range}`);
  const title = m[1].replace(/''/g, "'");
  if (!m[2]) return { title, r1: 0, c1: 0, r2: null, c2: null };
  const c1 = columnNumber(m[2]) - 1;
  const r1 = m[3] ? Number(m[3]) - 1 : 0;
  const c2 = m[4] ? columnNumber(m[4]) - 1 : m[3] ? c1 : c1;
  const r2 = m[5] ? Number(m[5]) - 1 : m[4] ? null : m[3] ? r1 : null;
  return { title, r1, c1, r2, c2 };
}

const trimRow = (row: SheetCell[]) => {
  const out = [...row];
  while (out.length && (out[out.length - 1] === null || out[out.length - 1] === '' || out[out.length - 1] === undefined)) out.pop();
  return out;
};

export function fakeGoogleSheets(initial: Record<string, SheetCell[][]> = {}, opts: { fail?: number; failOnce?: number; rowCount?: number } = {}) {
  const tabs: Tab[] = Object.entries(initial).map(([title, rows], i) => ({ sheetId: i + 1, title, rows: rows.map((r) => [...r]), rowCount: opts.rowCount ?? Math.max(1000, rows.length), columnCount: 26 }));
  const requests: SheetsRequest[] = [];
  let failOnce = opts.failOnce;
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
  const error = (status: number, message: string) => json(status, { error: { code: status, message, status: 'FAILED' } });
  // Google matches a tab's title whatever its case, and keeps titles unique that way.
  const find = (title: string) => tabs.find((t) => t.title.toLowerCase() === title.toLowerCase());

  const fetch = async (url: unknown, init?: unknown): Promise<Response> => {
    const u = new URL(String(url));
    const { method, body, headers } = init as { method: string; body?: string; headers: Record<string, string> };
    const sent = body ? (JSON.parse(body) as Record<string, unknown>) : null;
    const path = u.pathname.replace(`/v4/spreadsheets/${SPREADSHEET_ID}`, '');
    requests.push({ method, path: decodeURIComponent(path), query: Object.fromEntries(u.searchParams), body: sent, auth: headers.Authorization });
    if (opts.fail) return error(opts.fail, 'The caller does not have permission');
    if (failOnce) {
      const status = failOnce;
      failOnce = undefined;
      return error(status, 'Quota exceeded');
    }
    if (!u.pathname.startsWith(`/v4/spreadsheets/${SPREADSHEET_ID}`)) return error(404, 'Requested entity was not found.');

    if (path === '' && method === 'GET') {
      return json(200, { properties: { title: 'Books' }, sheets: tabs.map((t) => ({ properties: { sheetId: t.sheetId, title: t.title, gridProperties: { rowCount: t.rowCount, columnCount: t.columnCount } } })) });
    }
    if (path === ':batchUpdate' && method === 'POST') {
      const replies: unknown[] = [];
      type Request = {
        addSheet?: { properties: { title: string; gridProperties: { rowCount: number; columnCount: number } } };
        appendDimension?: { sheetId: number; dimension: 'ROWS' | 'COLUMNS'; length: number };
      };
      for (const request of (sent!.requests as Request[]) ?? []) {
        if (request.addSheet) {
          const p = request.addSheet.properties;
          if (find(p.title)) return error(400, `A sheet with the name "${p.title}" already exists.`);
          const tab: Tab = { sheetId: tabs.length + 1, title: p.title, rows: [], rowCount: p.gridProperties.rowCount, columnCount: p.gridProperties.columnCount };
          tabs.push(tab);
          replies.push({ addSheet: { properties: { sheetId: tab.sheetId, title: tab.title } } });
        } else if (request.appendDimension) {
          const grow = request.appendDimension;
          const tab = tabs.find((t) => t.sheetId === grow.sheetId)!;
          if (grow.dimension === 'ROWS') tab.rowCount += grow.length;
          else tab.columnCount += grow.length;
          replies.push({});
        }
      }
      return json(200, { replies });
    }
    if (path === '/values:batchUpdate' && method === 'POST') {
      if (sent!.valueInputOption !== 'RAW') return error(400, 'the adapter writes RAW only');
      for (const { range, values } of sent!.data as { range: string; values: SheetCell[][] }[]) {
        const r = parseRange(range);
        const tab = find(r.title);
        if (!tab) return error(400, `Unable to parse range: ${range}`);
        const lastRow = r.r1 + values.length - 1;
        const lastColumn = r.c1 + Math.max(...values.map((v) => v.length)) - 1;
        if (lastRow >= tab.rowCount || lastColumn >= tab.columnCount) return error(400, `Range (${range}) exceeds grid limits. Max rows: ${tab.rowCount}, max columns: ${tab.columnCount}`);
        values.forEach((row, i) => {
          const target = (tab.rows[r.r1 + i] ??= []);
          row.forEach((cell, j) => {
            while (target.length < r.c1 + j) target.push('');
            target[r.c1 + j] = cell;
          });
        });
        for (let i = 0; i < tab.rows.length; i += 1) tab.rows[i] ??= [];
      }
      return json(200, { totalUpdatedCells: 1 });
    }
    const values = /^\/values\/(.+?)(:clear)?$/.exec(path);
    if (values) {
      const range = decodeURIComponent(values[1]);
      const r = parseRange(range);
      const tab = find(r.title);
      if (!tab) return error(400, `Unable to parse range: ${range}`);
      if (values[2] && method === 'POST') {
        for (let i = r.r1; i <= (r.r2 ?? tab.rows.length - 1) && i < tab.rows.length; i += 1) {
          for (let j = r.c1; j <= (r.c2 ?? 1000) && j < (tab.rows[i]?.length ?? 0); j += 1) tab.rows[i][j] = '';
        }
        return json(200, { clearedRange: range });
      }
      const rows = tab.rows.slice(r.r1, r.r2 === null ? undefined : r.r2 + 1).map((row) => trimRow((row ?? []).slice(r.c1, r.c2 === null ? undefined : r.c2 + 1)));
      while (rows.length && !rows[rows.length - 1].length) rows.pop();
      return json(200, { range, majorDimension: 'ROWS', ...(rows.length ? { values: rows } : {}) });
    }
    return error(404, 'Requested entity was not found.');
  };

  const deps: SafePostDeps = { resolve: async () => [{ address: '142.250.183.10', family: 4 }], fetch: fetch as never };
  let dropped = 0;
  const access: GoogleSheetsAccess = { clientEmail: SERVICE_ACCOUNT, token: async () => 'ya29.test-token', dropToken: () => (dropped += 1) };
  /** A tab's cells as Google would answer them: trailing empty cells and rows left out. */
  const tab = (title: string) => {
    const t = find(title);
    if (!t) return undefined;
    const rows = t.rows.map((r) => trimRow(r ?? []));
    while (rows.length && !rows[rows.length - 1].length) rows.pop();
    return rows;
  };
  return { deps, access, requests, tab, tabs, dropped: () => dropped };
}
