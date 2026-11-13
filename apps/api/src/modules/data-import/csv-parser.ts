/**
 * RFC 4180 CSV reader. Handles quoted fields with embedded delimiters, quotes
 * and line breaks, a UTF-8 byte order mark, CRLF or LF line endings, and
 * comma, semicolon, tab or pipe delimiters (detected from the header line).
 *
 * Values are returned exactly as written (no type coercion, nothing
 * evaluated), so a cell such as `=SUM(A1)` stays text for the validator to
 * reject.
 */
export class CsvParseError extends Error {
  constructor(message: string, readonly line: number) {
    super(message);
  }
}

const CANDIDATE_DELIMITERS = [',', ';', '\t', '|'] as const;

/** The delimiter that splits the first line into the most fields, outside quotes. */
export function detectDelimiter(text: string): string {
  const firstLine = firstLogicalLine(text);
  let best: string = ',';
  let bestCount = 0;
  for (const delimiter of CANDIDATE_DELIMITERS) {
    let count = 0;
    let quoted = false;
    for (const ch of firstLine) {
      if (ch === '"') quoted = !quoted;
      else if (!quoted && ch === delimiter) count++;
    }
    if (count > bestCount) {
      best = delimiter;
      bestCount = count;
    }
  }
  return best;
}

function firstLogicalLine(text: string): string {
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') quoted = !quoted;
    else if (!quoted && (ch === '\n' || ch === '\r')) return text.slice(0, i);
  }
  return text;
}

export function parseCsv(input: string, options: { maxRows?: number; delimiter?: string } = {}): string[][] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const delimiter = options.delimiter ?? detectDelimiter(text);
  const maxRows = options.maxRows ?? Number.POSITIVE_INFINITY;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let fieldStartedQuoted = false;
  let line = 1;
  let i = 0;

  const endField = () => {
    row.push(field);
    field = '';
    fieldStartedQuoted = false;
  };
  const endRow = () => {
    endField();
    // A line with a single empty field is a blank line: skipped.
    if (!(row.length === 1 && row[0] === '')) rows.push(row);
    row = [];
  };

  while (i < text.length) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i++;
        // After a closing quote only a delimiter or a line break may follow.
        const next = text[i];
        if (next !== undefined && next !== delimiter && next !== '\n' && next !== '\r') {
          throw new CsvParseError(`Unexpected character after a closing quote on line ${line}`, line);
        }
        continue;
      }
      if (ch === '\n') line++;
      field += ch;
      i++;
      continue;
    }
    if (ch === '"') {
      if (field.length > 0 || fieldStartedQuoted) {
        throw new CsvParseError(`A quote appears inside an unquoted value on line ${line}`, line);
      }
      quoted = true;
      fieldStartedQuoted = true;
      i++;
      continue;
    }
    if (ch === delimiter) {
      endField();
      i++;
      continue;
    }
    if (ch === '\r' || ch === '\n') {
      endRow();
      if (ch === '\r' && text[i + 1] === '\n') i++;
      i++;
      line++;
      if (rows.length >= maxRows) return rows;
      continue;
    }
    field += ch;
    i++;
  }
  if (quoted) throw new CsvParseError(`A quoted value is not closed (started before line ${line})`, line);
  if (field.length > 0 || row.length > 0 || fieldStartedQuoted) endRow();
  return rows.slice(0, Number.isFinite(maxRows) ? maxRows : rows.length);
}
