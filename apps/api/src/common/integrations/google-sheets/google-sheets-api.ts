import { assertAllowedUrl, EgressBlockedError, safeJsonRequest, type EgressPolicy, type SafePostDeps } from '@/common/net/safe-egress';

/**
 * Google Sheets API v4 (#195): the version every call here is written against, so it belongs to
 * the code, not to a connection. A connection is a Google Cloud service account; it reaches a
 * spreadsheet once the spreadsheet is shared with the service account's email as an editor.
 */
export const GOOGLE_SHEETS_API_URL = 'https://sheets.googleapis.com';
export const GOOGLE_SHEETS_API_VERSION = 'v4';
/** Google's OAuth token endpoint, which a service account's signed assertion is exchanged at. */
export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
/** Read and write the spreadsheets shared with the service account; nothing else in Google. */
export const GOOGLE_SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';

/** A call may wait on a large sheet; still bounded. */
export const GOOGLE_SHEETS_TIMEOUT_MS = 20_000;
/** The most rows a sheet read by the adapter may hold: Google's own limit is 10 million cells. */
export const MAX_SHEET_ROWS = 20_000;
/** An answer the adapter reads: a sheet of MAX_SHEET_ROWS short rows. */
const MAX_RESPONSE_BYTES = 16 * 1024 * 1024;
/**
 * The largest request the adapter sends to Google: the egress default (64 KB, sized for webhooks) would refuse a
 * full batch of invoice rows or a shop's stock. Google advises payloads of at most 2 MB.
 */
export const GOOGLE_SHEETS_MAX_BODY_BYTES = 2 * 1024 * 1024;
/** Writes are sent in batches of about this much, so no one request nears the limit. */
export const WRITE_BATCH_BYTES = 1024 * 1024;

/** How the adapter reaches Google Sheets as one service account. */
export type GoogleSheetsAccess = {
  /** The service account's email, which a spreadsheet is shared with. */
  readonly clientEmail: string;
  /** An access token for the Sheets scope, cached until shortly before it expires. */
  token(purpose: string): Promise<string>;
  /** Forgets the cached token, after Google refused it. */
  dropToken(): void;
};

/** A call that did not succeed; `retryable` when the same call may succeed later. */
export class GoogleSheetsError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
    /** The HTTP status Google answered with, when it answered. */
    readonly status?: number,
  ) {
    super(message);
    this.name = 'GoogleSheetsError';
  }
}

export type GoogleSheetsCall = {
  readonly policy: EgressPolicy;
  readonly deps?: SafePostDeps;
  /** Why the key is used, for the vault's audit trail. */
  readonly purpose: string;
};

export type SheetCell = string | number | boolean | null;

/** Statuses worth sending again: throttling (Sheets allows 60 writes a minute per account), a timeout, Google's own failure. */
const RETRYABLE_STATUSES = new Set([408, 429, 500, 502, 503, 504]);
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, 300);

/** A spreadsheet's id, from the id itself or the spreadsheet's address (…/spreadsheets/d/{id}/edit). */
export function spreadsheetIdOf(input: string): string | null {
  const text = input.trim();
  const fromUrl = /^https:\/\/docs\.google\.com\/spreadsheets\/d\/([A-Za-z0-9_-]{20,100})(?:[/?#]|$)/.exec(text);
  if (fromUrl) return fromUrl[1];
  return /^[A-Za-z0-9_-]{20,100}$/.test(text) ? text : null;
}

/** A tab's name in an A1 range: always quoted, a quote doubled. */
export const a1Sheet = (title: string) => `'${title.replace(/'/g, "''")}'`;

/** The letters of a 1-based column number: 1 → A, 27 → AA. */
export function columnLetters(n: number): string {
  let out = '';
  for (let k = n; k > 0; k = Math.floor((k - 1) / 26)) out = String.fromCharCode(65 + ((k - 1) % 26)) + out;
  return out;
}

/**
 * One call to the v4 API. The endpoint must pass the egress check before a token is asked for,
 * and no redirect is followed, since the request carries the token. A token Google refuses (401)
 * is dropped and a fresh one tried once.
 *
 * Failures are GoogleSheetsError. Google answers an error as { error: { code, message, status } };
 * one worth sending again later is network trouble, throttling (429) or Google's own failure (5xx).
 * Anything else (a spreadsheet not shared with the account, a missing tab, a bad range) needs a person.
 */
export async function sheetsRequest<T>(
  access: GoogleSheetsAccess,
  method: 'GET' | 'POST',
  path: string,
  options: { readonly query?: Readonly<Record<string, string>>; readonly body?: unknown },
  call: GoogleSheetsCall,
): Promise<T> {
  const url = new URL(`${GOOGLE_SHEETS_API_URL}/${GOOGLE_SHEETS_API_VERSION}/spreadsheets/${path}`);
  for (const [name, value] of Object.entries(options.query ?? {})) url.searchParams.set(name, value);
  const policy = {
    ...call.policy,
    timeoutMs: Math.max(call.policy.timeoutMs, GOOGLE_SHEETS_TIMEOUT_MS),
    maxBodyBytes: Math.max(call.policy.maxBodyBytes, GOOGLE_SHEETS_MAX_BODY_BYTES),
  };
  // Before any secret: a request the guard would refuse never signs an assertion.
  assertAllowedUrl(url.toString(), policy);

  const send = async () => {
    let token: string;
    try {
      token = await access.token(call.purpose);
    } catch (err) {
      if (err instanceof EgressBlockedError) throw err;
      const retryable = (err as { retryable?: unknown }).retryable === true;
      throw new GoogleSheetsError(`service account: ${(err as Error).message}`, retryable);
    }
    try {
      return await safeJsonRequest(method, url.toString(), method === 'POST' ? (options.body ?? {}) : undefined, { Authorization: `Bearer ${token}` }, policy, call.deps, MAX_RESPONSE_BYTES);
    } catch (err) {
      if (err instanceof EgressBlockedError) throw err;
      // Network trouble: a timeout, a reset, a DNS failure.
      throw new GoogleSheetsError((err as Error).message, true);
    }
  };

  let res = await send();
  if (res.status === 401) {
    access.dropToken();
    res = await send();
  }
  let parsed: unknown;
  try {
    parsed = res.body === '' ? null : JSON.parse(res.body);
  } catch {
    throw new GoogleSheetsError(`Google did not answer JSON (HTTP ${res.status})`, RETRYABLE_STATUSES.has(res.status), res.status);
  }
  if (res.status < 200 || res.status >= 300) throw httpFailure(res.status, parsed, access.clientEmail);
  return parsed as T;
}

/** What an answer other than 2xx means, with Google's own message when it gave one. */
function httpFailure(status: number, body: unknown, clientEmail: string): GoogleSheetsError {
  const error = body && typeof body === 'object' && 'error' in body ? ((body as { error?: unknown }).error as Record<string, unknown> | null) : null;
  const message = typeof error?.message === 'string' && error.message.trim() ? oneLine(error.message) : undefined;
  const meaning: Record<number, string> = {
    401: 'Google refused the service account (HTTP 401): check its key, and that the key is not deleted or disabled',
    403: `the service account cannot open this spreadsheet (HTTP 403): share it with ${clientEmail} as an editor, and enable the Google Sheets API in its Google Cloud project`,
    404: 'no such spreadsheet (HTTP 404): check its id or address',
    429: 'throttled by Google (HTTP 429)',
  };
  const base = meaning[status] ?? `HTTP ${status}`;
  return new GoogleSheetsError(message && status !== 401 && status !== 403 ? `${base}: ${message}` : base, RETRYABLE_STATUSES.has(status), status);
}

/** A tab as the adapter needs it: its id, title and size. */
export type SheetTab = { readonly sheetId: number; readonly title: string; readonly rowCount: number; readonly columnCount: number };

type RawSpreadsheet = { properties?: { title?: unknown }; sheets?: { properties?: { sheetId?: unknown; title?: unknown; gridProperties?: { rowCount?: unknown; columnCount?: unknown } } }[] };

/** The spreadsheet's title and its tabs. */
export async function spreadsheetTabs(access: GoogleSheetsAccess, spreadsheetId: string, call: GoogleSheetsCall): Promise<{ title: string; tabs: SheetTab[] }> {
  const data = await sheetsRequest<RawSpreadsheet>(
    access,
    'GET',
    encodeURIComponent(spreadsheetId),
    { query: { fields: 'properties.title,sheets.properties(sheetId,title,gridProperties(rowCount,columnCount))' } },
    call,
  );
  const tabs = (data?.sheets ?? [])
    .map((s) => s.properties)
    .filter((p): p is NonNullable<typeof p> => Boolean(p) && typeof p!.title === 'string' && typeof p!.sheetId === 'number')
    .map((p) => ({ sheetId: p.sheetId as number, title: p.title as string, rowCount: Number(p.gridProperties?.rowCount ?? 0), columnCount: Number(p.gridProperties?.columnCount ?? 0) }));
  return { title: typeof data?.properties?.title === 'string' ? data.properties.title : '', tabs };
}

/** The tab with this title, as Google matches one: a spreadsheet's tab titles are unique whatever their case. */
export const tabNamed = (tabs: readonly SheetTab[], title: string): SheetTab | undefined => tabs.find((t) => t.title.toLowerCase() === title.toLowerCase());

/**
 * The tab with this title (in any case, as Google matches it: write to the title it returns), made with a frozen
 * header row when the spreadsheet has none.
 */
export async function findOrAddTab(access: GoogleSheetsAccess, spreadsheetId: string, title: string, call: GoogleSheetsCall): Promise<SheetTab> {
  const { tabs } = await spreadsheetTabs(access, spreadsheetId, call);
  const found = tabNamed(tabs, title);
  if (found) return found;
  const rowCount = 1000;
  const columnCount = 26;
  const answer = await sheetsRequest<{ replies?: { addSheet?: { properties?: { sheetId?: unknown } } }[] }>(
    access,
    'POST',
    `${encodeURIComponent(spreadsheetId)}:batchUpdate`,
    { body: { requests: [{ addSheet: { properties: { title, gridProperties: { rowCount, columnCount, frozenRowCount: 1 } } } }] } },
    call,
  );
  const sheetId = answer?.replies?.[0]?.addSheet?.properties?.sheetId;
  if (typeof sheetId !== 'number') throw new GoogleSheetsError(`Google did not make the tab ${title}`, false);
  return { sheetId, title, rowCount, columnCount };
}

/** Grows a tab to at least this many rows and columns: writing past its last row or column is refused. */
export async function growTab(
  access: GoogleSheetsAccess,
  spreadsheetId: string,
  tab: SheetTab,
  size: { readonly rows: number; readonly columns: number },
  call: GoogleSheetsCall,
): Promise<SheetTab> {
  const requests: unknown[] = [];
  if (tab.rowCount < size.rows) requests.push({ appendDimension: { sheetId: tab.sheetId, dimension: 'ROWS', length: size.rows - tab.rowCount } });
  if (tab.columnCount < size.columns) requests.push({ appendDimension: { sheetId: tab.sheetId, dimension: 'COLUMNS', length: size.columns - tab.columnCount } });
  if (!requests.length) return tab;
  await sheetsRequest(access, 'POST', `${encodeURIComponent(spreadsheetId)}:batchUpdate`, { body: { requests } }, call);
  return { ...tab, rowCount: Math.max(tab.rowCount, size.rows), columnCount: Math.max(tab.columnCount, size.columns) };
}

/**
 * The cells of a range as Google stores them (numbers as numbers, dates as their shown text).
 * Trailing empty rows and cells are left out, as Google answers.
 */
export async function readValues(access: GoogleSheetsAccess, spreadsheetId: string, range: string, call: GoogleSheetsCall): Promise<SheetCell[][]> {
  const data = await sheetsRequest<{ values?: unknown }>(
    access,
    'GET',
    `${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}`,
    { query: { majorDimension: 'ROWS', valueRenderOption: 'UNFORMATTED_VALUE', dateTimeRenderOption: 'FORMATTED_STRING' } },
    call,
  );
  const rows = Array.isArray(data?.values) ? (data.values as unknown[]) : [];
  return rows.map((row) => (Array.isArray(row) ? row.map((cell) => (typeof cell === 'string' || typeof cell === 'number' || typeof cell === 'boolean' ? cell : null)) : []));
}

type ValueRange = { readonly range: string; readonly values: readonly (readonly SheetCell[])[] };

/**
 * Writes ranges of cells as given (RAW): a value starting with "=" stays text and is never run as a
 * formula, so nothing a customer typed into an invoice or product can act in the spreadsheet.
 * The ranges go in batches of about WRITE_BATCH_BYTES, in order; callers keep each range well under
 * that (a few hundred rows), so a large write is a few requests, each of them accepted.
 */
export async function writeValues(access: GoogleSheetsAccess, spreadsheetId: string, data: readonly ValueRange[], call: GoogleSheetsCall): Promise<void> {
  for (const batch of writeBatches(data)) {
    await sheetsRequest(access, 'POST', `${encodeURIComponent(spreadsheetId)}/values:batchUpdate`, { body: { valueInputOption: 'RAW', data: batch } }, call);
  }
}

/** The ranges in order, grouped so each group's JSON stays near WRITE_BATCH_BYTES; a range too large for any request is refused. */
export function writeBatches(data: readonly ValueRange[]): ValueRange[][] {
  const batches: ValueRange[][] = [];
  let batch: ValueRange[] = [];
  let size = 0;
  for (const range of data) {
    const bytes = Buffer.byteLength(JSON.stringify(range));
    if (bytes > GOOGLE_SHEETS_MAX_BODY_BYTES - 1024) throw new GoogleSheetsError(`a write to ${range.range} is larger than Google takes in one request`, false);
    if (batch.length && size + bytes > WRITE_BATCH_BYTES) {
      batches.push(batch);
      batch = [];
      size = 0;
    }
    batch.push(range);
    size += bytes + 1;
  }
  if (batch.length) batches.push(batch);
  return batches;
}

/** Clears the values (not the formatting) of a range. */
export async function clearValues(access: GoogleSheetsAccess, spreadsheetId: string, range: string, call: GoogleSheetsCall): Promise<void> {
  await sheetsRequest(access, 'POST', `${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}:clear`, { body: {} }, call);
}
