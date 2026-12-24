import { posix } from 'node:path';
import * as XLSX from 'xlsx';
import { FileRejectedError, MAX_COLUMNS, readZipDirectory, readZipPart } from './file-inspection';

/**
 * What a cell holds. `kind` is what Excel took it for: a number typed as a number is not the same as its digits typed as text.
 * `merged` is a cell without a value of its own, under a merged one that has a value.
 */
export type SheetCell = { kind: 'text' | 'number' | 'day' | 'broken' | 'merged'; text: string; /** How Excel shows a number. */ format?: string };

/** Everything that is no letter, sign or space, but line breaks and what joins letters in Indian scripts. */
const INVISIBLE = /[^\P{C}\n\u200c\u200d]/gu;
/** Text without what nobody sees. Two that look the same are the same afterwards. */
export const tidy = (text: string) => text.normalize('NFC').replace(/\r\n?/g, '\n').replace(/\t/g, ' ').replace(INVISIBLE, '').trim();

const EXCEL_ROWS = 1_048_576;
const EXCEL_TEXT = 32_767;
/** A full list of 500 people has a third of this. */
const MOST_TAGS = 250_000;

const unreadable = () => new FileRejectedError('CORRUPT_FILE', 'The workbook could not be read. Open it in Excel and save it again as .xlsx.');
const tooMuch = () => new FileRejectedError('TOO_LARGE', 'The first sheet has far more cells than a list of people needs. Copy the rows into a new workbook.');

type Parts = { sheet: string; texts: string | null; styles: string | null; date1904: boolean };

const tagsOf = (part: string, name: string): string[] => part.match(new RegExp(`<(?:\\w+:)?${name}(?=[\\s/>])[^<>]*>`, 'g')) ?? [];
const valueOf = (tag: string, attribute: string) => new RegExp(`\\s(?:\\w+:)?${attribute}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag)?.slice(1).find((value) => value !== undefined) ?? '';

/** The parts of the workbook that say what the cells of the first sheet hold. */
function partsOf(buffer: Buffer): Parts {
  const entries = new Map(readZipDirectory(buffer).map((entry) => [entry.name.toLowerCase(), entry]));
  let left = MOST_TAGS;
  const read = (path: string): string | null => {
    const entry = entries.get(path.toLowerCase());
    if (!entry) return null;
    // One sign for each byte: the names of the tags are plain, and everything else goes on as it is.
    const part = readZipPart(buffer, entry).toString('latin1');
    if (part.includes('\0')) throw unreadable();
    for (let at = part.indexOf('<'); at >= 0; at = part.indexOf('<', at + 1)) {
      left -= 1;
      if (left < 0) throw tooMuch();
    }
    return part;
  };
  const book = tagsOf(read('[Content_Types].xml') ?? '', 'Override').find((tag) => valueOf(tag, 'ContentType').endsWith('.main+xml'));
  const path = (book ? valueOf(book, 'PartName') : 'xl/workbook.xml').replace(/^\//, '');
  const { dir, base } = posix.parse(path);
  const workbook = read(path);
  const links = tagsOf(read(posix.join(dir, '_rels', `${base}.rels`)) ?? '', 'Relationship').map((tag) => {
    const target = valueOf(tag, 'Target');
    return { id: valueOf(tag, 'Id'), kind: valueOf(tag, 'Type').split('/').pop(), path: target.startsWith('/') ? target.slice(1) : posix.join(dir, target) };
  });
  const linked = (kind: string) => links.find((link) => link.kind === kind)?.path;
  const sheets = new Map(links.flatMap((link) => (link.kind === 'worksheet' ? [[link.id, link.path] as const] : [])));
  const first = tagsOf(workbook ?? '', 'sheet').map((tag) => sheets.get(valueOf(tag, 'id'))).find(Boolean);
  const sheet = first ? read(first) : null;
  if (!workbook || !sheet) throw unreadable();
  const [texts, styles] = [linked('sharedStrings'), linked('styles')].map((part) => (part ? read(part) : null));
  return { sheet, texts, styles, date1904: /^(1|true)$/.test(valueOf(tagsOf(workbook, 'workbookPr')[0] ?? '', 'date1904')) };
}

const LINK = /<(?:\w+:)?hyperlink\s[^<>]*>/g;
const FORMULA = /<(?:\w+:)?f(?=[\s/>])[^<>]*(?:\/>|>[^<]*<\/(?:\w+:)?f>)/g;

/** The values alone: a link is none, and of a formula only counts that there is one. */
function valuesOf(sheet: string): string {
  const values = sheet.replace(LINK, ' ').replace(FORMULA, '<f>0</f>');
  if (/t="(?:shared|array)"/.test(values)) throw unreadable();
  return values;
}

const OFFICE = 'http://schemas.openxmlformats.org';
const TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml';

/** A workbook with this one sheet, its texts and its formats, and nothing else. */
function workbookOf({ sheet, texts, styles, date1904 }: Parts): Buffer {
  const parts = [
    { path: 'worksheets/sheet1.xml', kind: 'worksheet', text: valuesOf(sheet) },
    { path: 'sharedStrings.xml', kind: 'sharedStrings', text: texts },
    { path: 'styles.xml', kind: 'styles', text: styles },
  ].filter((part): part is typeof part & { text: string } => part.text !== null);
  const zip = XLSX.CFB.utils.cfb_new();
  const add = (path: string, text: string) => XLSX.CFB.utils.cfb_add(zip, path, Buffer.from(text, 'latin1'));
  add('[Content_Types].xml', `<Types xmlns="${OFFICE}/package/2006/content-types"><Override PartName="/xl/workbook.xml" ContentType="${TYPE}.sheet.main+xml"/>${parts.map(({ path, kind }) => `<Override PartName="/xl/${path}" ContentType="${TYPE}.${kind}+xml"/>`).join('')}</Types>`);
  add('xl/workbook.xml', `<workbook xmlns="${OFFICE}/spreadsheetml/2006/main" xmlns:r="${OFFICE}/officeDocument/2006/relationships"><workbookPr date1904="${date1904 ? 1 : 0}"/><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>`);
  add('xl/_rels/workbook.xml.rels', `<Relationships xmlns="${OFFICE}/package/2006/relationships">${parts.map(({ path, kind }, place) => `<Relationship Id="rId${place + 1}" Type="${OFFICE}/officeDocument/2006/relationships/${kind}" Target="${path}"/>`).join('')}</Relationships>`);
  for (const { path, text } of parts) add(`xl/${path}`, text);
  return XLSX.CFB.write(zip, { fileType: 'zip', type: 'buffer' }) as Buffer;
}

type LibraryCell = XLSX.CellObject;
type LibrarySheet = { '!data'?: (LibraryCell | undefined)[][]; '!merges'?: XLSX.Range[] };

/**
 * The first sheet of an .xlsx that assertSafeXlsx let through, by row and column. Empty cells are missing. Nothing is cut
 * off or left out: a cell that cannot be read as a value is `broken`.
 */
export function readFirstSheet(buffer: Buffer): (SheetCell | undefined)[][] {
  const parts = partsOf(buffer);
  let sheet: LibrarySheet | undefined;
  try {
    const workbook = XLSX.read(workbookOf(parts), { type: 'buffer', dense: true, cellNF: true, sheetStubs: true, cellFormula: true, cellHTML: false, cellStyles: false, cellText: false, cellDates: false, bookVBA: false });
    sheet = workbook.Sheets[workbook.SheetNames[0]] as LibrarySheet | undefined;
  } catch (error) {
    if (error instanceof FileRejectedError) throw error;
  }
  if (!sheet) throw unreadable();
  const cellOf = cellReader(parts.date1904);
  const rows = sheet['!data'] ?? [];
  if (rows.length > EXCEL_ROWS) throw unreadable();
  const cells = Array.from(rows, (row = []) => {
    // One cell can stand far outside the table, and every step after this goes over all of it.
    if (row.length > MAX_COLUMNS && Object.entries(row).some(([at, cell]) => Number(at) >= MAX_COLUMNS && cell && cellOf(cell))) {
      throw new FileRejectedError('TOO_WIDE', `The first sheet has cells to the right of column ${XLSX.utils.encode_col(MAX_COLUMNS - 1)}. Delete these columns.`);
    }
    return row.slice(0, MAX_COLUMNS).map((cell) => cell && cellOf(cell));
  });
  markMerged(cells, sheet['!merges'] ?? []);
  return cells;
}

/** The same long text or format can stand in many cells, so each is looked at once. */
function cellReader(date1904: boolean): (cell: LibraryCell) => SheetCell | undefined {
  const [tidied, dates] = [new Map<string, string>(), new Map<string, boolean>()];
  const once = <T>(known: Map<string, T>, key: string, make: (key: string) => T): T => {
    if (!known.has(key)) known.set(key, make(key));
    return known.get(key)!;
  };
  return ({ t, v, z, f }) => {
    // A formula that was never worked out has no value: it must not look like an empty cell.
    if (t === 'e' || (t === 'z' && f)) return { kind: 'broken', text: '' };
    if (t === 'z' || v === undefined || v === null) return undefined;
    if (t === 'n') {
      const [value, format] = [Number(v), String(z ?? '')];
      if (!once(dates, format, (one) => !!XLSX.SSF.is_date(one))) return { kind: 'number', text: String(value), format };
      const day = XLSX.SSF.parse_date_code(value, { date1904 });
      return day ? { kind: 'day', text: [String(day.y).padStart(4, '0'), String(day.m).padStart(2, '0'), String(day.d).padStart(2, '0')].join('-') } : { kind: 'broken', text: '' };
    }
    const text = t === 'b' ? String(v).toUpperCase() : once(tidied, String(v), tidy);
    if (text.length > EXCEL_TEXT) throw unreadable();
    return text ? { kind: 'text', text } : undefined;
  };
}

/** Excel shows the value over all cells of a merged one, but only the first of them holds it. */
function markMerged(cells: (SheetCell | undefined)[][], merged: XLSX.Range[]): void {
  let left = MOST_TAGS;
  for (const { s, e } of merged) {
    if (!cells[s.r]?.[s.c]) continue;
    for (let row = s.r; row <= Math.min(e.r, cells.length - 1); row += 1) {
      for (let column = s.c; column <= Math.min(e.c, MAX_COLUMNS - 1); column += 1) {
        left -= 1;
        if (left < 0) throw tooMuch();
        cells[row][column] ??= { kind: 'merged', text: '' };
      }
    }
  }
}

/** A number as Excel shows it: 7 with the format "EMP"000 is EMP007. */
export function shownNumber({ text, format }: SheetCell): string {
  if (!format || format === 'General' || format === '@' || format.length > 255) return text;
  try {
    return tidy(String(XLSX.SSF.format(format, Number(text))));
  } catch {
    return text;
  }
}
