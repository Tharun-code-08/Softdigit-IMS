import { createHash } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import * as XLSX from 'xlsx';
import { CsvParseError, parseCsv } from './csv-parser';

/**
 * Checks and reads an uploaded spreadsheet. Everything here runs on untrusted
 * bytes, so each check is done before any parser sees the file:
 *
 * - the extension, the declared MIME type and the file's own signature must agree
 *   (a renamed executable or a PDF called .csv is refused);
 * - XLSX archives are checked from their zip directory for macro projects,
 *   external links, too many entries and a decompressed size far beyond the
 *   upload (zip bombs) before SheetJS inflates them;
 * - SheetJS reads values only: no formulas, HTML, styles, VBA or external data;
 * - CSV must be text (UTF-8, no NUL bytes).
 */
export type SpreadsheetKind = 'csv' | 'xlsx' | 'xls';

export class FileRejectedError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

export type ParsedSheet = { name: string; rows: string[][] };

const EXTENSION_KIND: Record<string, SpreadsheetKind> = { csv: 'csv', xlsx: 'xlsx', xls: 'xls' };

/** MIME types browsers and operating systems actually send for each kind. */
const ALLOWED_MIME: Record<SpreadsheetKind, ReadonlySet<string>> = {
  csv: new Set(['text/csv', 'application/csv', 'text/plain', 'application/vnd.ms-excel', 'text/x-csv', 'application/octet-stream']),
  xlsx: new Set(['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/zip', 'application/octet-stream']),
  xls: new Set(['application/vnd.ms-excel', 'application/octet-stream', 'application/x-ole-storage']),
};

const ZIP_SIGNATURE = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
const OLE_SIGNATURE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);

/** Decompressed bytes allowed per uploaded byte, and in total. */
const MAX_INFLATION_RATIO = 100;
const MAX_INFLATED_BYTES = 200 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 2_000;
const MAX_COLUMNS = 200;
const MAX_CELL_LENGTH = 5_000;

export function sha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

/**
 * A display name safe to store and show: no directories, control characters or
 * characters outside a conservative set. It is never used to build a path.
 */
export function sanitizeFileName(raw: string): string {
  const base = (raw ?? '').split(/[\\/]/).pop() ?? '';
  const cleaned = base
    .normalize('NFKC')
    // eslint-disable-next-line no-control-regex -- stripping control characters is the point
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[^A-Za-z0-9._ ()-]/g, '_')
    .replace(/\.{2,}/g, '.')
    .replace(/^[.\s]+/, '')
    .trim();
  const limited = cleaned.length > 120 ? cleaned.slice(cleaned.length - 120) : cleaned;
  return limited || 'upload';
}

export function extensionOf(fileName: string): string {
  const match = /\.([A-Za-z0-9]+)$/.exec(fileName);
  return match ? match[1].toLowerCase() : '';
}

/** Checks extension, MIME type and signature agree. Returns the kind. */
export function detectKind(fileName: string, mimeType: string, buffer: Buffer): SpreadsheetKind {
  const ext = extensionOf(fileName);
  if (ext === 'xlsm' || ext === 'xlsb' || ext === 'xltm') {
    throw new FileRejectedError('MACRO_FILE_REJECTED', 'Macro-enabled or binary workbooks are not accepted. Save the sheet as .xlsx or .csv.');
  }
  const kind = EXTENSION_KIND[ext];
  if (!kind) throw new FileRejectedError('UNSUPPORTED_FILE_TYPE', 'Upload a .csv, .xlsx or .xls file.');
  const mime = (mimeType || 'application/octet-stream').split(';')[0].trim().toLowerCase();
  if (!ALLOWED_MIME[kind].has(mime)) {
    throw new FileRejectedError('MIME_TYPE_MISMATCH', `A .${ext} file was sent as ${mime}. Upload the original spreadsheet file.`);
  }
  if (buffer.length === 0) throw new FileRejectedError('EMPTY_FILE', 'The file is empty.');

  const startsWith = (sig: Buffer) => buffer.length >= sig.length && buffer.subarray(0, sig.length).equals(sig);
  if (kind === 'xlsx' && !startsWith(ZIP_SIGNATURE)) {
    // An encrypted .xlsx is an OLE container; say so rather than "corrupt".
    if (startsWith(OLE_SIGNATURE)) {
      throw new FileRejectedError('ENCRYPTED_WORKBOOK', 'This workbook is password-protected or not a real .xlsx file. Remove the password and save it as .xlsx.');
    }
    throw new FileRejectedError('INVALID_FILE_SIGNATURE', 'The file content is not an Excel .xlsx workbook.');
  }
  if (kind === 'xls' && !startsWith(OLE_SIGNATURE)) {
    throw new FileRejectedError('INVALID_FILE_SIGNATURE', 'The file content is not an Excel .xls workbook.');
  }
  if (kind === 'csv') assertText(buffer);
  return kind;
}

function assertText(buffer: Buffer) {
  if (startsWithAny(buffer, [ZIP_SIGNATURE, OLE_SIGNATURE, Buffer.from('%PDF'), Buffer.from('MZ')])) {
    throw new FileRejectedError('INVALID_FILE_SIGNATURE', 'The file is not a CSV text file.');
  }
  if (buffer.includes(0)) {
    throw new FileRejectedError('INVALID_FILE_SIGNATURE', 'The file contains binary data and is not a CSV text file. Save it as CSV (UTF-8).');
  }
  const decoded = new TextDecoder('utf-8', { fatal: false }).decode(buffer);
  // U+FFFD appears for byte sequences that are not UTF-8.
  const invalid = (decoded.match(/�/g) ?? []).length;
  if (invalid > 0 && invalid / Math.max(decoded.length, 1) > 0.001) {
    throw new FileRejectedError('INVALID_ENCODING', 'The CSV file is not UTF-8 encoded. Save it as "CSV UTF-8".');
  }
}

function startsWithAny(buffer: Buffer, signatures: Buffer[]) {
  return signatures.some((sig) => buffer.length >= sig.length && buffer.subarray(0, sig.length).equals(sig));
}

type ZipEntry = { name: string; uncompressedSize: number; localHeaderOffset: number };

/** Reads the zip central directory without inflating anything. */
export function readZipDirectory(buffer: Buffer): ZipEntry[] {
  // End of central directory record: signature 0x06054b50, within the last 64 KiB + 22 bytes.
  const minOffset = Math.max(0, buffer.length - 65_557);
  let eocd = -1;
  for (let i = buffer.length - 22; i >= minOffset; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new FileRejectedError('CORRUPT_FILE', 'The workbook is damaged (no zip directory). Open and re-save it in Excel.');
  const entryCount = buffer.readUInt16LE(eocd + 10);
  const dirOffset = buffer.readUInt32LE(eocd + 16);
  if (entryCount === 0xffff || dirOffset === 0xffffffff) {
    throw new FileRejectedError('UNSUPPORTED_FILE_TYPE', 'ZIP64 workbooks are not supported. Split the data into smaller files.');
  }
  if (entryCount > MAX_ZIP_ENTRIES) throw new FileRejectedError('MALICIOUS_FILE', 'The workbook has an unusual number of parts and was refused.');
  const entries: ZipEntry[] = [];
  let p = dirOffset;
  for (let n = 0; n < entryCount; n++) {
    if (p + 46 > buffer.length || buffer.readUInt32LE(p) !== 0x02014b50) {
      throw new FileRejectedError('CORRUPT_FILE', 'The workbook is damaged (bad zip directory). Open and re-save it in Excel.');
    }
    const uncompressedSize = buffer.readUInt32LE(p + 24);
    const nameLength = buffer.readUInt16LE(p + 28);
    const extraLength = buffer.readUInt16LE(p + 30);
    const commentLength = buffer.readUInt16LE(p + 32);
    const localHeaderOffset = buffer.readUInt32LE(p + 42);
    const name = buffer.subarray(p + 46, p + 46 + nameLength).toString('utf8');
    entries.push({ name, uncompressedSize, localHeaderOffset });
    p += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

/** `mostBytes`: what the workbook may take unpacked. */
export function assertSafeXlsx(buffer: Buffer, mostBytes = MAX_INFLATED_BYTES) {
  const entries = readZipDirectory(buffer);
  const names = entries.map((e) => e.name.toLowerCase());
  if (!names.includes('[content_types].xml') || !names.some((n) => n.startsWith('xl/'))) {
    throw new FileRejectedError('INVALID_FILE_SIGNATURE', 'The file is a zip archive but not an Excel workbook.');
  }
  if (names.some((n) => n.endsWith('vbaproject.bin') || n.includes('activex'))) {
    throw new FileRejectedError('MACRO_FILE_REJECTED', 'The workbook contains macros or ActiveX controls and was refused. Save it as a plain .xlsx.');
  }
  if (names.some((n) => n.startsWith('xl/externallinks/') || n.startsWith('xl/connections'))) {
    throw new FileRejectedError('MALICIOUS_FILE', 'The workbook links to external data and was refused. Copy the values into a new workbook.');
  }
  if (names.some((n) => n.includes('..') || n.startsWith('/'))) {
    throw new FileRejectedError('MALICIOUS_FILE', 'The workbook contains unsafe paths and was refused.');
  }
  const budget = Math.min(mostBytes, buffer.length * MAX_INFLATION_RATIO);
  const inflated = entries.reduce((sum, e) => sum + e.uncompressedSize, 0);
  if (inflated > budget) throw zipBomb();
  assertRealInflatedSize(buffer, entries, budget);
}

const zipBomb = () => new FileRejectedError('MALICIOUS_FILE', 'The workbook expands to far more data than its size suggests and was refused.');
const damagedZip = () => new FileRejectedError('CORRUPT_FILE', 'The workbook is damaged (bad zip entry). Open and re-save it in Excel.');

/**
 * The sizes in the zip directory are written by whoever made the file. SheetJS ignores
 * them: it inflates every entry from its local header until the compressed stream ends,
 * in pure JS, so a crafted file can make it do far more work than the directory admits
 * and stall the API for everyone. So each entry is inflated here first with native zlib,
 * capped at what is left of the budget, and must come out exactly as large as declared.
 */
function assertRealInflatedSize(buffer: Buffer, entries: ZipEntry[], budget: number) {
  let total = 0;
  for (const entry of entries) {
    const p = entry.localHeaderOffset;
    if (p + 30 > buffer.length || buffer.readUInt32LE(p) !== 0x04034b50) throw damagedZip();
    const method = buffer.readUInt16LE(p + 8);
    const dataStart = p + 30 + buffer.readUInt16LE(p + 26) + buffer.readUInt16LE(p + 28);
    if (dataStart > buffer.length) throw damagedZip();
    if (method === 0) {
      // Stored: copied as is, so bounded by the file itself.
      total += entry.uncompressedSize;
    } else if (method === 8) {
      let size: number;
      try {
        size = inflateRawSync(buffer.subarray(dataStart), { maxOutputLength: Math.max(budget - total, 1) }).length;
      } catch (err) {
        if ((err as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE') throw zipBomb();
        throw damagedZip();
      }
      if (size !== entry.uncompressedSize) {
        throw new FileRejectedError('MALICIOUS_FILE', 'The workbook does not match its own zip directory and was refused. Open and re-save it in Excel.');
      }
      total += size;
    } else {
      throw new FileRejectedError('UNSUPPORTED_FILE_TYPE', 'The workbook uses an unsupported compression method. Open and re-save it in Excel.');
    }
    if (total > budget) throw zipBomb();
  }
}

/** A cell as text: numbers keep full precision, dates become ISO dates. */
function cellText(cell: XLSX.CellObject | undefined): string {
  if (!cell || cell.v === undefined || cell.v === null) return '';
  if (cell.t === 'd' && cell.v instanceof Date) return cell.v.toISOString().slice(0, 10);
  if (cell.t === 'n' && typeof cell.v === 'number') {
    // Cells formatted as dates come through as serial numbers with a date format.
    if (cell.z && /[dmy]/i.test(String(cell.z)) && !/[#0]/.test(String(cell.z))) {
      const parsed = XLSX.SSF.parse_date_code(cell.v);
      if (parsed) return `${parsed.y}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`;
    }
    return String(cell.v);
  }
  if (cell.t === 'b') return cell.v ? 'TRUE' : 'FALSE';
  if (cell.t === 'e') return '#ERROR';
  return String(cell.v);
}

function trimRows(rows: string[][]): string[][] {
  const out = rows.map((r) => r.slice(0, MAX_COLUMNS).map((v) => (v.length > MAX_CELL_LENGTH ? v.slice(0, MAX_CELL_LENGTH) : v)));
  while (out.length && out[out.length - 1].every((v) => v.trim() === '')) out.pop();
  return out;
}

/**
 * Parses the file into sheets of text cells. `maxRows` bounds the work done on a
 * file with more rows than the plan allows (the caller reports the overflow).
 */
export function parseSpreadsheet(kind: SpreadsheetKind, buffer: Buffer, maxRows: number): ParsedSheet[] {
  if (kind === 'csv') {
    try {
      const text = new TextDecoder('utf-8').decode(buffer);
      return [{ name: 'CSV', rows: trimRows(parseCsv(text, { maxRows })) }];
    } catch (err) {
      if (err instanceof CsvParseError) throw new FileRejectedError('MALFORMED_CSV', err.message);
      throw err;
    }
  }
  if (kind === 'xlsx') assertSafeXlsx(buffer);
  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(buffer, {
      type: 'buffer',
      cellFormula: false,
      cellHTML: false,
      cellStyles: false,
      cellText: false,
      cellDates: false,
      bookVBA: false,
      bookDeps: false,
      bookFiles: false,
      sheetStubs: false,
      dense: true,
      WTF: false,
      sheetRows: maxRows,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (/password|encrypt/i.test(message)) {
      throw new FileRejectedError('ENCRYPTED_WORKBOOK', 'This workbook is password-protected. Remove the password and upload it again.');
    }
    throw new FileRejectedError('CORRUPT_FILE', 'The workbook could not be read. Open and re-save it in Excel, or export it as CSV.');
  }
  const sheets: ParsedSheet[] = [];
  for (const name of workbook.SheetNames.slice(0, 50)) {
    const sheet = workbook.Sheets[name];
    if (!sheet) continue;
    const dense = (sheet as unknown as { '!data'?: (XLSX.CellObject | undefined)[][] })['!data'];
    const rows: string[][] = [];
    if (dense) {
      for (const row of dense.slice(0, maxRows)) rows.push((row ?? []).map(cellText));
    } else if (sheet['!ref']) {
      const range = XLSX.utils.decode_range(sheet['!ref']);
      for (let r = range.s.r; r <= Math.min(range.e.r, range.s.r + maxRows - 1); r++) {
        const row: string[] = [];
        for (let c = range.s.c; c <= range.e.c; c++) row.push(cellText(sheet[XLSX.utils.encode_cell({ r, c })]));
        rows.push(row);
      }
    }
    sheets.push({ name: name.slice(0, 100), rows: trimRows(rows) });
  }
  if (!sheets.length) throw new FileRejectedError('EMPTY_FILE', 'The workbook has no sheets.');
  return sheets;
}

/** The first row that looks like a header: mostly text, mostly filled, within the first rows. */
export function detectHeaderRow(rows: string[][]): number {
  const limit = Math.min(rows.length, 20);
  let best = 0;
  let bestScore = -1;
  for (let i = 0; i < limit; i++) {
    const cells = rows[i].map((v) => v.trim());
    const filled = cells.filter(Boolean);
    if (filled.length < 2) continue;
    const textual = filled.filter((v) => Number.isNaN(Number(v.replace(/,/g, '')))).length;
    const unique = new Set(filled.map((v) => v.toLowerCase())).size;
    const score = textual * 2 + unique - (filled.length - textual) * 3;
    if (score > bestScore) {
      bestScore = score;
      best = i;
    }
  }
  return best + 1; // 1-based row number in the sheet
}

/** What a cell holds. `kind` is what Excel took it for: a number typed as a number is not the same as its digits typed as text. */
export type SheetCell = { kind: 'text' | 'number' | 'day' | 'broken'; text: string };

/** Everything that is no letter, sign or space, but line breaks and what joins letters in Indian scripts. */
const INVISIBLE = /[^\P{C}\n\u200c\u200d]/gu;
const EXCEL_ROWS = 1_048_576;

function cellOf(cell: XLSX.CellObject, date1904: boolean): SheetCell | undefined {
  // A formula that was never worked out has no value: it must not look like an empty cell.
  if (cell.t === 'e' || (cell.t === 'z' && cell.f)) return { kind: 'broken', text: '' };
  if (cell.t === 'z' || cell.v === undefined || cell.v === null) return undefined;
  if (cell.t === 'n') {
    const value = Number(cell.v);
    if (!XLSX.SSF.is_date(String(cell.z ?? ''))) return { kind: 'number', text: String(value) };
    const day = XLSX.SSF.parse_date_code(value, { date1904 });
    return day ? { kind: 'day', text: [String(day.y).padStart(4, '0'), String(day.m).padStart(2, '0'), String(day.d).padStart(2, '0')].join('-') } : { kind: 'broken', text: '' };
  }
  const text = (cell.t === 'b' ? String(cell.v).toUpperCase() : String(cell.v)).normalize('NFC').replace(/\r\n?/g, '\n').replace(/\t/g, ' ').replace(INVISIBLE, '').trim();
  return text ? { kind: 'text', text } : undefined;
}

/**
 * The first sheet of an .xlsx that assertSafeXlsx let through, by row and column. Empty cells are missing. Nothing is cut
 * off or left out: a cell that cannot be read as a value is `broken`.
 */
export function readFirstSheet(buffer: Buffer): (SheetCell | undefined)[][] {
  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(buffer, { type: 'buffer', dense: true, sheets: 0, cellNF: true, sheetStubs: true, cellFormula: true, cellHTML: false, cellStyles: false, cellText: false, cellDates: false, bookVBA: false });
  } catch {
    throw new FileRejectedError('CORRUPT_FILE', 'The workbook could not be read. Open it in Excel and save it again as .xlsx.');
  }
  const date1904 = !!workbook.Workbook?.WBProps?.date1904;
  const sheet = workbook.Sheets[workbook.SheetNames[0]] as { '!data'?: (XLSX.CellObject | undefined)[][] } | undefined;
  const rows = sheet?.['!data'] ?? [];
  // One cell can stand far outside the table, and every step after this goes over all of it.
  if (rows.length > EXCEL_ROWS || rows.some((row) => row && row.length > MAX_COLUMNS)) {
    throw new FileRejectedError('TOO_WIDE', `The first sheet has cells to the right of column ${XLSX.utils.encode_col(MAX_COLUMNS - 1)}. Delete these columns.`);
  }
  return Array.from(rows, (row) => (row ?? []).map((cell) => cell && cellOf(cell, date1904)));
}
