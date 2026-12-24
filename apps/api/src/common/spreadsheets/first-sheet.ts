import { posix } from 'node:path';
import { SSF, utils } from 'xlsx';
import { FileRejectedError, MAX_COLUMNS, readZipDirectory, readZipPart } from './file-inspection';

/**
 * What a cell holds. `kind` is what Excel took it for: a number typed as a number is not the same as its digits typed as text.
 * `merged` is a cell without a value of its own, under a merged one that has a value.
 */
export type SheetCell = { kind: 'text' | 'number' | 'day' | 'broken' | 'merged'; text: string; /** How Excel shows a number. */ format?: string };
type Row = (SheetCell | undefined)[];

/** Everything that is no letter, sign or space, but line breaks and what joins letters in Indian scripts. */
const INVISIBLE = /[^\P{C}\n\u200c\u200d]/gu;
/** Text without what nobody sees. Two that look the same are the same afterwards. */
export const tidy = (text: string) => composed(visible(text));
const composed = (seen: string) => seen.normalize('NFC').trim();
const visible = (text: string) => text.replace(/\r\n?/g, '\n').replace(/\t/g, ' ').replace(INVISIBLE, '');

const LAST = { row: 1_048_575, column: 16_383 };
/** A full list of 500 people has a third of this. */
const MOST_TAGS = 250_000;
/** Attributes, and signs that are written in another way. The same list with each letter as &#2965; has half of this. */
const MOST_SIGNS = 1_000_000;
/** The places of all rows, up to the last cell of each. The same list has 11,000. */
const MOST_PLACES = 1_000_000;
/** All different texts together. */
const MOST_LETTERS = 2_000_000;
/** Ten times the longest field. */
const MOST_TEXT = 5_000;
/** A cell of Excel holds 32,767 signs, and each can take ten in the file. */
const MOST_WRITTEN = 400_000;
/** The value of an attribute: a path, an id, a format. */
const LONGEST_VALUE = 1_000;
/** Excel takes no longer number format. */
const LONGEST_FORMAT = 255;
/** No word of any script puts so many marks on one letter. */
const MARKS = /(?<!\p{M})\p{M}{30}/u;

const unreadable = () => new FileRejectedError('CORRUPT_FILE', 'The workbook could not be read. Open it in Excel and save it again as .xlsx.');
const tooMuch = () => new FileRejectedError('TOO_LARGE', 'The first sheet has far more cells than a list of people needs. Copy the rows into a new workbook.');
const tooWide = () => new FileRejectedError('TOO_WIDE', `The first sheet has cells to the right of column ${utils.encode_col(MAX_COLUMNS - 1)}. Delete these columns.`);
const tooLong = (cell: string) => new FileRejectedError('TOO_LONG', `Cell ${cell} holds more text than any column takes. Shorten it.`);

/** One tag, and the text up to the next one. `within`: the tags around it, from the outside. */
type Tag = { name: string; place: 'start' | 'end' | 'empty'; within: readonly string[]; attributes: string; text: string };

/** Every tag in its order, without its prefix. What no usual program writes is refused. */
function* tagsOf(part: string): Generator<Tag> {
  const within: string[] = [];
  let next = 0;
  for (let at = part.indexOf('<'); at >= 0; at = next) {
    const end = endOf(part, at);
    next = part.indexOf('<', end);
    if (part[at + 1] === '?') continue;
    const found = /^<(\/?)(?:[\w.-]+:)?([\w.-]+)(?=[\s/>])/.exec(part.slice(at, end + 1));
    if (!found) throw unreadable();
    const [start, slash, name] = found;
    const place = slash ? 'end' : part[end - 1] === '/' ? 'empty' : 'start';
    if (place === 'end' && within.pop() !== name) throw unreadable();
    yield { name, place, within, attributes: part.slice(at + start.length, end), text: place === 'start' ? part.slice(end + 1, next < 0 ? undefined : next) : '' };
    if (place === 'start') within.push(name);
  }
  if (within.length) throw unreadable();
}

/** Where a tag ends. A value in quotes may hold a ">". */
function endOf(part: string, start: number): number {
  let quote = '';
  for (let at = start + 1; at < part.length; at += 1) {
    const sign = part[at];
    if (quote) quote = sign === quote ? '' : quote;
    else if (sign === '"' || sign === "'") quote = sign;
    else if (sign === '>') return at;
    else if (sign === '<') break;
  }
  throw unreadable();
}

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
/** The text as it was typed: &amp;amp; is &amp;, and Excel writes _x000D_ for a sign that has no place in the file. */
function typed(text: string): string {
  if (text.length > MOST_WRITTEN) throw unreadable();
  return text
    .replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(\w{1,4}));/gi, (all, decimal, hex, name) => (name ? NAMED[name] ?? all : signOf(decimal ? Number(decimal) : parseInt(hex, 16))))
    .replace(/_x([\dA-Fa-f]{4})_/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}
const signOf = (code: number) => (code <= 0x10ffff ? String.fromCodePoint(code) : '\ufffd');

function valueOf(attributes: string, name: string): string {
  const next = /\s*(?:[\w.-]+:)?([\w.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;
  for (let found = next.exec(attributes); found; found = next.exec(attributes)) {
    if (found[1] !== name) continue;
    const value = typed(found[2] ?? found[3]);
    if (value.length > LONGEST_VALUE) throw unreadable();
    return value;
  }
  return '';
}

/** A program may write a comment anywhere between the tags. */
function withoutComments(part: string): string {
  const pieces: string[] = [];
  let from = 0;
  for (let at = part.indexOf('<!--'); at >= 0; at = part.indexOf('<!--', from)) {
    const end = part.indexOf('-->', at + 4);
    if (end < 0) throw unreadable();
    pieces.push(part.slice(from, at));
    from = end + 3;
  }
  return pieces.length ? pieces.join('') + part.slice(from) : part;
}

/** `isWorkedOut`: false when Excel has to work out every formula first, so what the file holds for one is no value yet. */
type Parts = { sheet: string; texts: string; styles: string; date1904: boolean; isWorkedOut: boolean };

/** The parts of the workbook that say what the cells of the first sheet hold: the first one that somebody sees in Excel. */
function partsOf(buffer: Buffer): Parts {
  const entries = new Map(readZipDirectory(buffer).map((entry) => [entry.name.toLowerCase(), entry]));
  const left = { tags: MOST_TAGS, signs: MOST_SIGNS };
  const count = (kind: keyof typeof left, part: string, sign: string) => {
    for (let at = part.indexOf(sign); at >= 0; at = part.indexOf(sign, at + 1)) {
      left[kind] -= 1;
      if (left[kind] < 0) throw tooMuch();
    }
  };
  const read = (path: string): string => {
    const entry = entries.get(path.toLowerCase());
    if (!entry) return '';
    const part = readZipPart(buffer, entry).toString('utf8');
    if (part.includes('\0')) throw unreadable();
    count('tags', part, '<');
    for (const sign of ['=', '&', '_x']) count('signs', part, sign);
    return withoutComments(part);
  };
  const named = (part: string, name: string) => [...tagsOf(part)].filter((tag) => tag.name === name && tag.place !== 'end').map(({ attributes }) => attributes);

  const book = named(read('[Content_Types].xml'), 'Override').find((tag) => valueOf(tag, 'ContentType').endsWith('.main+xml'));
  const path = (book ? valueOf(book, 'PartName') : 'xl/workbook.xml').replace(/^\//, '');
  const { dir, base } = posix.parse(path);
  const workbook = read(path);
  const links = named(read(posix.join(dir, '_rels', `${base}.rels`)), 'Relationship').map((tag) => ({ id: valueOf(tag, 'Id'), kind: valueOf(tag, 'Type').split('/').pop(), target: valueOf(tag, 'Target') }));
  const linked = (target: string) => read(target.startsWith('/') ? target.slice(1) : posix.join(dir, target));
  const sheets = new Map(links.flatMap(({ id, kind, target }) => (kind === 'worksheet' ? [[id, target] as const] : [])));
  const first = named(workbook, 'sheet').filter((tag) => !/hidden$/i.test(valueOf(tag, 'state'))).map((tag) => sheets.get(valueOf(tag, 'id'))).find(Boolean);
  const sheet = first && linked(first);
  if (!sheet) throw unreadable();
  const [texts, styles] = ['sharedStrings', 'styles'].map((kind) => { const link = links.find((one) => one.kind === kind); return link ? linked(link.target) : ''; });
  const isSet = (tag: string, attribute: string) => /^(1|true)$/.test(valueOf(named(workbook, tag)[0] ?? '', attribute));
  return { sheet, texts, styles, date1904: isSet('workbookPr', 'date1904'), isWorkedOut: !isSet('calcPr', 'fullCalcOnLoad') };
}

/** Text in several fonts comes in pieces. How it is spoken (rPh) is no part of it. */
const isText = ({ name, place, within }: Tag) => name === 't' && place === 'start' && within.at(-1) !== 'rPh';

/** The texts that the cells point to. */
function textsOf(part: string): string[] {
  const texts: string[] = [];
  for (const tag of tagsOf(part)) {
    if (tag.name === 'si' && tag.place !== 'end') texts.push('');
    else if (isText(tag) && texts.length) texts[texts.length - 1] += typed(tag.text);
  }
  return texts;
}

const DAY = 'd/m/yyyy';
/** The formats that a file only names by their number, as far as they change how a number looks. */
const BUILT_IN = new Map([
  [1, '0'], [2, '0.00'], [3, '#,##0'], [4, '#,##0.00'], [9, '0%'], [10, '0.00%'], [11, '0.00E+00'], [12, '# ?/?'], [13, '# ??/??'],
  [37, '#,##0 ;(#,##0)'], [38, '#,##0 ;[Red](#,##0)'], [39, '#,##0.00;(#,##0.00)'], [40, '#,##0.00;[Red](#,##0.00)'], [48, '##0.0E+0'], [49, '@'],
  ...[[14, 22], [27, 36], [45, 47], [50, 58]].flatMap(([from, to]) => Array.from({ length: to - from + 1 }, (_, at): [number, string] => [from + at, DAY])),
]);

/** The number format of each style. */
function formatsOf(part: string): string[] {
  const [own, formats] = [new Map<number, string>(), [] as number[]];
  for (const { name, place, within, attributes } of tagsOf(part)) {
    if (place === 'end') continue;
    if (name === 'numFmt' && within.at(-1) === 'numFmts') own.set(Number(valueOf(attributes, 'numFmtId')), valueOf(attributes, 'formatCode'));
    if (name === 'xf' && within.at(-1) === 'cellXfs') formats.push(Number(valueOf(attributes, 'numFmtId')));
  }
  return formats.map((id) => own.get(id) ?? BUILT_IN.get(id) ?? 'General');
}

/** B7 as row 6 and column 1. */
function placeOf(name: string): { row: number; column: number } {
  if (!/^[A-Z]{1,3}[1-9]\d{0,6}$/.test(name)) throw unreadable();
  const { r: row, c: column } = utils.decode_cell(name);
  if (row > LAST.row || column > LAST.column) throw unreadable();
  return { row, column };
}

/**
 * The first sheet of an .xlsx that assertSafeXlsx let through, by row and column. Empty cells are missing. Nothing is cut
 * off or left out: a cell that cannot be read as a value is `broken`.
 */
export function readFirstSheet(buffer: Buffer): Row[] {
  const { sheet, ...parts } = partsOf(buffer);
  const meaningOf = cellReader(parts);
  const [rows, merged]: [Row[], string[]] = [[], []];
  let places = MOST_PLACES;
  let at = { row: -1, column: -1 };
  let cell: FileCell = { type: '', style: 0, value: null, isFormula: false };
  for (const tag of tagsOf(sheet)) {
    const { name, place, within, attributes, text } = tag;
    if (name === 'mergeCell' && place !== 'end') merged.push(valueOf(attributes, 'ref'));
    if (within[1] !== 'sheetData') continue;
    if (name === 'row' && within.length === 2 && place !== 'end') {
      // The place of a row or a cell may be missing: then it is the one after the last.
      at = { row: Number(valueOf(attributes, 'r') || at.row + 2) - 1, column: -1 };
      if (!(Number.isInteger(at.row) && at.row >= 0 && at.row <= LAST.row)) throw unreadable();
    } else if (name === 'c' && within.length === 3 && place !== 'end') {
      const known = valueOf(attributes, 'r');
      at = known ? placeOf(known) : { ...at, column: at.column + 1 };
      cell = { type: valueOf(attributes, 't'), style: Number(valueOf(attributes, 's')), value: null, isFormula: false };
    } else if (name === 'c' && within.length === 3) {
      const found = meaningOf(cell, at);
      // A cell without a value can have a colour, wherever it stands.
      if (found && at.column >= MAX_COLUMNS) throw tooWide();
      if (!found) continue;
      const row = (rows[at.row] ??= []);
      places -= Math.max(0, at.column + 1 - row.length);
      if (places < 0) throw tooMuch();
      row[at.column] = found;
    } else if (name === 'f' && within.length === 4 && place !== 'end') {
      cell.isFormula = true;
    } else if ((name === 'v' && within.length === 4 && place !== 'end') || (within[3] === 'c' && isText(tag))) {
      cell.value = (cell.value ?? '') + typed(text);
    }
  }
  markMerged(rows, merged);
  return Array.from(rows, (row = []) => Array.from(row));
}

type FileCell = { type: string; style: number; value: string | null; isFormula: boolean };

function cellReader(parts: Omit<Parts, 'sheet'>): (cell: FileCell, at: { row: number; column: number }) => SheetCell | undefined {
  const [texts, formats] = [textsOf(parts.texts), formatsOf(parts.styles)];
  // The same text or format can stand in many cells, so each is looked at once.
  const [tidied, days] = [new Map<string, string | null>(), new Map<string, boolean>()];
  let letters = MOST_LETTERS;
  const once = <T>(known: Map<string, T>, key: string, make: (key: string) => T): T => {
    if (!known.has(key)) known.set(key, make(key));
    return known.get(key)!;
  };
  const broken: SheetCell = { kind: 'broken', text: '' };
  const textOf = (text: string, { row, column }: { row: number; column: number }): SheetCell | undefined => {
    const read = once(tidied, text, (one) => {
      letters -= one.length;
      if (letters < 0) throw tooMuch();
      const seen = visible(one);
      return one.length > MOST_TEXT || MARKS.test(seen) ? null : composed(seen);
    });
    if (read === null) throw tooLong(utils.encode_cell({ r: row, c: column }));
    // Somebody's program has lost a letter here.
    if (read.includes('\ufffd')) return broken;
    return read ? { kind: 'text', text: read } : undefined;
  };
  const dayOf = (day: string): SheetCell => (/^\d{4}-\d{2}-\d{2}/.test(day) ? { kind: 'day', text: day.slice(0, 10) } : broken);
  const numberOf = (typedNumber: string, format: string): SheetCell => {
    const value = Number(typedNumber);
    if (!Number.isFinite(value)) return broken;
    if (!once(days, format, (one) => SSF.is_date(one))) return { kind: 'number', text: String(value), format };
    const day = SSF.parse_date_code(value, { date1904: parts.date1904 });
    return day ? dayOf([String(day.y).padStart(4, '0'), String(day.m).padStart(2, '0'), String(day.d).padStart(2, '0')].join('-')) : broken;
  };
  return ({ type, style, value, isFormula }, at) => {
    // A formula that was never worked out must not look like an empty cell. One whose result is an empty text is one.
    const hasResult = parts.isWorkedOut && value !== null && (!!value.trim() || type === 'str' || type === 'inlineStr');
    if (type === 'e' || (isFormula && !hasResult)) return broken;
    if (!value?.trim()) return undefined;
    if (type === '' || type === 'n') return numberOf(value, formats[style] ?? 'General');
    if (type === 'str' || type === 'inlineStr') return textOf(value, at);
    if (type === 'b') return { kind: 'text', text: value === '1' || value === 'true' ? 'TRUE' : 'FALSE' };
    if (type === 'd') return dayOf(value);
    const shared = type === 's' && /^\d+$/.test(value) ? texts[Number(value)] : undefined;
    if (shared === undefined) throw unreadable();
    return textOf(shared, at);
  };
}

/** Excel shows the value over all cells of a merged one, but only the first of them holds it. */
function markMerged(rows: Row[], merged: string[]): void {
  let left = MOST_TAGS;
  for (const range of merged) {
    const [from, to = from] = range.split(':').map(placeOf);
    if (to.column < from.column || !rows[from.row]?.[from.column]) continue;
    for (let row = from.row; row <= Math.min(to.row, rows.length - 1); row += 1) {
      for (let column = from.column; column <= Math.min(to.column, MAX_COLUMNS - 1); column += 1) {
        left -= 1;
        if (left < 0) throw tooMuch();
        if (rows[row]) rows[row][column] ??= { kind: 'merged', text: '' };
      }
    }
  }
}

/** A number as Excel shows it: 7 with the format "EMP"000 is EMP007. A language without a sign for money shows nothing. */
export function shownNumber({ text, format = '' }: SheetCell): string {
  if (format.length > LONGEST_FORMAT) return text;
  const plain = format.replace(/\[\$-[^\]]*\]/g, '');
  if (!plain || plain === 'General' || plain === '@') return text;
  try {
    return tidy(String(SSF.format(plain, Number(text))));
  } catch {
    return text;
  }
}
