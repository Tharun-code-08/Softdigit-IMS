import { z } from 'zod';
import { MAX_READING_LINES, READING_KINDS, READING_LANGUAGES, READING_LEGIBILITY, UNCLEAR_FIELDS, type Reading, type ReadingLine } from './reading.types';

const nullable = (schema: Record<string, unknown>) => ({ anyOf: [schema, { type: 'null' }] });
const str = { type: 'string' };
const num = { type: 'number' };

/**
 * The JSON Schema the reading call is forced to answer in (Claude structured outputs). Every field is required and
 * "not on the paper" is null, so the model has no way to leave something out quietly. Limits that the structured
 * outputs do not take (line count, string length) are applied by `parseReading` instead.
 */
export const READING_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['kind', 'language', 'legibility', 'party', 'date', 'reference', 'total', 'lines', 'transcript', 'notes'],
  properties: {
    kind: { type: 'string', enum: [...READING_KINDS] },
    language: { type: 'string', enum: [...READING_LANGUAGES] },
    legibility: { type: 'string', enum: [...READING_LEGIBILITY] },
    party: nullable({
      type: 'object',
      additionalProperties: false,
      required: ['name', 'phone', 'gstin', 'role'],
      properties: { name: nullable(str), phone: nullable(str), gstin: nullable(str), role: { type: 'string', enum: ['supplier', 'customer', 'unknown'] } },
    }),
    date: nullable(str),
    reference: nullable(str),
    total: nullable(num),
    lines: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['written', 'english', 'code', 'quantity', 'unit', 'rate', 'amount', 'mrp', 'crossedOut', 'note', 'unclear'],
        properties: {
          written: str,
          english: str,
          code: nullable(str),
          quantity: nullable(num),
          unit: nullable(str),
          rate: nullable(num),
          amount: nullable(num),
          mrp: nullable(num),
          crossedOut: { type: 'boolean' },
          note: nullable(str),
          unclear: { type: 'array', items: { type: 'string', enum: [...UNCLEAR_FIELDS] } },
        },
      },
    },
    transcript: str,
    notes: nullable(str),
  },
};

const text = (max: number) => z.string().transform((s) => s.replace(/\s+/g, ' ').trim().slice(0, max));
const optText = (max: number) =>
  z
    .string()
    .nullable()
    .transform((s) => {
      const t = (s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
      return t || null;
    });
// A figure is a finite, non-negative number; anything else is "not on the paper".
const figure = z
  .number()
  .nullable()
  .transform((n) => (n === null || !Number.isFinite(n) || n < 0 ? null : Math.round(n * 10_000) / 10_000));

const LineSchema = z.object({
  written: text(300),
  english: text(300),
  code: optText(80),
  quantity: figure,
  unit: optText(30),
  rate: figure,
  amount: figure,
  mrp: figure,
  crossedOut: z.boolean(),
  note: optText(200),
  unclear: z.array(z.enum(UNCLEAR_FIELDS)),
});

const ReadingSchema = z.object({
  kind: z.enum(READING_KINDS),
  language: z.enum(READING_LANGUAGES),
  legibility: z.enum(READING_LEGIBILITY),
  party: z
    .object({ name: optText(200), phone: optText(30), gstin: optText(20), role: z.enum(['supplier', 'customer', 'unknown']) })
    .nullable(),
  date: z
    .string()
    .nullable()
    .transform((s) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s.trim()) && !Number.isNaN(Date.parse(s.trim())) ? s.trim() : null)),
  reference: optText(80),
  total: figure,
  lines: z.array(LineSchema),
  transcript: z.string().transform((s) => s.trim().slice(0, 20_000)),
  notes: optText(1000),
});

export type ParsedReading = { reading: Reading; truncated: boolean };

/**
 * Checks the model's JSON and returns the reading: figures cleaned, empty lines dropped, at most MAX_READING_LINES
 * kept (`truncated` says so). Throws when the JSON is not a reading (a cut-off reply, for instance).
 */
export function parseReading(raw: string): ParsedReading {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new Error('The reading was not valid JSON');
  }
  const parsed = ReadingSchema.parse(json);
  const lines: ReadingLine[] = parsed.lines
    .map((l) => ({ ...l, english: l.english || l.written, written: l.written || l.english }))
    .filter((l) => l.written || l.english)
    .map((l) => doubtMultipliedQuantity(l, parsed.transcript));
  const truncated = lines.length > MAX_READING_LINES;
  return { reading: { ...parsed, lines: lines.slice(0, MAX_READING_LINES) }, truncated };
}

/** Tamil (௦-௯) and Devanagari (०-९) digits as ordinary ones, thousands commas taken out. */
function numbersIn(text: string): number[] {
  const plain = text
    .replace(/[௦-௯]/g, (d) => String(d.charCodeAt(0) - 0x0be6))
    .replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966))
    .replace(/(\d),(?=\d)/g, '$1')
    // The "x" of "x 10" and "10x2" is a times sign, not part of a word.
    .replace(/(?<!\p{L})[x×](?=\s*\d)/gu, ' ');
  // A digit inside a word or a code ("E2E", "MXKL9") is part of a name, not a figure.
  return (plain.match(/(?<![\p{L}\p{M}\d.])\d+(?:\.\d+)?/gu) ?? []).map(Number);
}

/**
 * "Rice 5kg x 10" read as quantity 50: the pack size multiplied into the count. A quantity that is nowhere on the line
 * but is two of the line's numbers multiplied is marked unclear, so the person confirms it before anything is approved.
 * It is not corrected here: "5 x 10" can honestly mean fifty.
 */
function doubtMultipliedQuantity(line: ReadingLine, transcript: string): ReadingLine {
  if (line.quantity === null || line.unclear.includes('quantity')) return line;
  const onPaper = transcript.split('\n').find((row) => row.includes(line.written)) ?? line.written;
  const numbers = numbersIn(onPaper);
  if (numbers.includes(line.quantity)) return line;
  const multiplied = numbers.some((a, i) => numbers.some((b, j) => i < j && a * b === line.quantity));
  return multiplied ? { ...line, unclear: [...line.unclear, 'quantity'] } : line;
}
