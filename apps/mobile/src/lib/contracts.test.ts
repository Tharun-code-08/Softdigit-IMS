import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { answerIn, differences, listIn } from '@/contracts/check';
import { CONTRACTS } from '@/contracts/index';
import { kindsIn, partsIn } from '@/contracts/parts';
import { amount, list, one, ownFields, text, z } from '@/contracts/shape';
import { CAN_BE_HIDDEN } from '@/lib/answer-check';
import { filesIn, read } from '@/lib/kit/source-files';

const FILES = filesIn('src/contracts');

describe('the contracts', () => {
  it('import nothing but zod and each other, as the tests of the server load them too', () => {
    const from = FILES.flatMap((file) => [...read(file).matchAll(/\bfrom '([^']+)'/g)].map(([, source]) => `${file}: ${source}`));
    expect(from.filter((line) => !/: (?:\.\/[\w-]+|zod\/mini)$/.test(line))).toEqual([]);
  });

  it('are all in the list that those tests go through', () => {
    const made = FILES.flatMap((file) => [...read(file).matchAll(/^export const \w+ = (?:one|list)\(\s*'([^']+)'/gm)].map(([, name]) => name));
    expect(made.length).toBeGreaterThan(40);
    expect(CONTRACTS.map(({ name }) => name).sort()).toEqual(made.sort());
  });

  it('have names that may stand in a report', () => {
    for (const { name } of CONTRACTS) expect(name).toMatch(/^[A-Za-z]+\.[A-Za-z]+$/);
    expect(new Set(CONTRACTS.map(({ name }) => name)).size).toBe(CONTRACTS.length);
  });

  it('have no shape whose names are data, and none that takes whatever comes', () => {
    const known = ['array', 'boolean', 'custom', 'nullable', 'number', 'object', 'optional', 'string'];
    expect([...new Set(CONTRACTS.flatMap(({ answer }) => kindsIn(answer)))].filter((kind) => !known.includes(kind))).toEqual([]);
  });

  it('each ask for something', () => {
    for (const contract of CONTRACTS) {
      const nothing = contract.pages ? { data: [{}], meta: { hasMore: false, nextCursor: null, page: 1, totalPages: 1, total: 1 } } : { data: {} };
      expect([contract.name, differences(contract, nothing).length > 0]).toEqual([contract.name, true]);
    }
  });
});

describe('a difference', () => {
  const sale = one('sale.one', 'GET', '/sale', z.object({ id: text, buyer: z.nullable(z.object({ name: text })), lines: z.array(z.object({ rate: amount })), own: ownFields }));
  const good = { id: 's1', buyer: null, lines: [{ rate: '12.50' }, { rate: 0 }], own: { grade: 'A' } };
  const wrongIn = (data: unknown) => differences(sale, { success: true, data });

  it('names the place, what should stand there, and what does', () => {
    expect(wrongIn(good)).toEqual([]);
    expect(wrongIn({ ...good, lines: [{ rate: '12.50' }, { price: 3 }] })).toEqual([{ field: 'lines.1.rate', expected: 'amount', got: 'missing' }]);
    expect(wrongIn({ ...good, id: 7, buyer: 'Ravi', lines: null, own: [] })).toEqual([
      { field: 'id', expected: 'text', got: 'number' },
      { field: 'buyer', expected: 'object', got: 'text' },
      { field: 'lines', expected: 'list', got: 'null' },
      { field: 'own', expected: 'object', got: 'list' },
    ]);
    expect(wrongIn('<html>')).toEqual([{ field: 'answer', expected: 'object', got: 'text' }]);
  });

  it('is no amount, when it is empty, a word, or no number', () => {
    const wrong = ['', ' ', 'free', '12,50', null, NaN, true].map((rate) => wrongIn({ ...good, lines: [{ rate }] }).length);
    expect(wrong).toEqual(wrong.map(() => 1));
    expect(['-3.1', '1e3', 0].flatMap((rate) => wrongIn({ ...good, lines: [{ rate }] }))).toEqual([]);
  });

  it('is also a field that can be empty and is not there', () => {
    const { buyer: _renamed, ...without } = good;
    expect(wrongIn(without)).toEqual([{ field: 'buyer', expected: 'object', got: 'missing' }]);
  });
});

describe('the pages of a list', () => {
  const row = z.object({ id: text });
  const rows = [{ id: 'a' }, { id: 'b' }];

  it('are read on by the cursor, by the number, or by the word that there is more', () => {
    expect(differences(list('a.list', '/a', row), { data: rows, meta: { hasMore: true, nextCursor: 'b' } })).toEqual([]);
    expect(differences(list('a.list', '/a', row, 'numbers'), { data: rows, meta: { page: 1, totalPages: 3, total: 60 } })).toEqual([]);
    // These stand beside their rows, inside the envelope.
    expect(differences(list('a.list', '/a', row, 'more'), { success: true, data: { data: rows, page: 1, total: 60, hasMore: true }, meta: { ts: 'x' } })).toEqual([]);
    expect(differences(list('a.list', '/a', row, 'whole'), { data: rows })).toEqual([]);
    expect(differences(list('a.list', '/a', row, 'counted'), { success: true, data: { items: rows, page: 1, limit: 500, total: 2 } })).toEqual([]);
  });

  it('are missed when what says so has another name', () => {
    expect(differences(list('a.list', '/a', row), { data: rows, meta: { hasMore: true, cursor: 'b' } })).toEqual([{ field: 'paging.nextCursor', expected: 'text', got: 'missing' }]);
    expect(differences(list('a.list', '/a', row), { data: { rows } })).toEqual([{ field: 'rows', expected: 'list', got: 'object' }]);
    expect(differences(list('a.list', '/a', row, 'counted'), { data: { items: rows, page: 1, size: 500, total: 2 } })).toEqual([{ field: 'paging.limit', expected: 'number', got: 'missing' }]);
  });

  it('are found in every envelope', () => {
    expect([listIn({ data: rows }).rows, listIn({ data: { data: rows } }).rows, listIn({ data: { items: rows } }).rows, listIn(rows).rows, answerIn({ data: { id: 'a' } }), answerIn({ id: 'a' })]).toEqual([rows, rows, rows, rows, { id: 'a' }, { id: 'a' }]);
  });
});

it('says which parts of a contract an answer had', () => {
  const sale = z.object({ buyer: z.nullable(z.object({ shop: z.nullable(z.object({ id: text })) })), lines: z.array(z.object({ notes: z.array(z.object({ id: text })) })), words: z.array(text), day: z.nullable(text), code: z.optional(text) });
  const seen = (value: unknown, pages?: 'whole') => Object.fromEntries(partsIn(pages ? list('s.list', '/s', sale, pages) : one('s.one', 'GET', '/s', sale), value));
  expect(seen({ buyer: null, lines: [], words: [], day: null })).toEqual({ buyer: false, 'buyer.shop': false, lines: false, 'lines.notes': false, code: false });
  // One of several lines is enough.
  expect(seen({ buyer: { shop: { id: 'a' } }, lines: [{ notes: [] }, { notes: [{ id: 'n' }] }], words: [], day: null, code: 'x' })).toEqual({ buyer: true, 'buyer.shop': true, lines: true, 'lines.notes': true, code: true });
  expect(seen([], 'whole')).toMatchObject({ rows: false, lines: false });
});

it('knows every field that the server lets a company hide', () => {
  const registry = readFileSync(path.resolve(__dirname, '../../../api/src/common/config/module-registry.ts'), 'utf8');
  const hideable = [...registry.matchAll(/\bcustomizableFields: \[([^\]]*)\]/g)].flatMap(([, names]) => names.split(',').map((name) => name.trim().replaceAll("'", '')).filter(Boolean));
  expect(hideable.length).toBeGreaterThan(5);
  expect([...new Set(hideable)].sort()).toEqual([...CAN_BE_HIDDEN].sort());
});
