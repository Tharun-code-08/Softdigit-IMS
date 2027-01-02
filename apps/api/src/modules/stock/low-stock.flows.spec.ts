import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative, sep } from 'path';

const SRC = join(__dirname, '..', '..');

/**
 * Every posting that takes stock out, by file: `tells` of them say when a product falls to its minimum
 * (LowStockService.announce), and the others are silent for the reason given. Somebody who adds a posting decides here
 * which it is.
 */
const FLOWS: Record<string, { tells: number; silent?: { postings: number; why: string } }> = {
  'modules/goods-issues/goods-issues.service.ts': { tells: 1 },
  'modules/pos/pos.service.ts': { tells: 1 },
  // Orders that are fulfilled, and delivery notes.
  'modules/sales-orders/sales-orders.service.ts': { tells: 1 },
  'modules/stock-transfers/stock-transfers.service.ts': { tells: 1 },
  'modules/damaged-stock/damaged-stock.service.ts': { tells: 1 },
  'modules/stocktake/stocktake.service.ts': { tells: 1 },
  // A batch that is written off.
  'modules/stock/inventory-lot.service.ts': { tells: 1 },
  // The goods that go back to a supplier.
  'modules/returns/returns.service.ts': { tells: 1, silent: { postings: 1, why: 'the damaged part of a customer return came in with the same document' } },
  'modules/goods-issues/goods-issue-returns.service.ts': { tells: 0, silent: { postings: 1, why: 'the damaged part of an issue return came in with the same document' } },
  'modules/products/products.service.ts': { tells: 0, silent: { postings: 2, why: 'somebody writes down what is there' } },
  'modules/accounting/opening/opening-balances.service.ts': { tells: 0, silent: { postings: 1, why: 'the goods go out and in again to take their confirmed value' } },
};

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return name.endsWith('.ts') && !/\.(spec|testing|d)\.ts$/.test(name) && !name.endsWith('.fake-spec.ts') ? [path] : [];
  });
const times = (text: string, call: RegExp) => [...text.matchAll(call)].length;

describe('what takes stock out', () => {
  const found = Object.fromEntries(
    sourceFiles(SRC)
      .map((path) => [relative(SRC, path).split(sep).join('/'), readFileSync(path, 'utf8')] as const)
      .map(([file, text]) => [file, { postings: times(text, /\.postOutflow\(/g), tells: times(text, /\.lowStock\??\.announce\(/g) }] as const)
      .filter(([, { postings, tells }]) => postings || tells),
  );

  it('says when a product falls to its minimum, or stands here with the reason why not', () => {
    const expected = Object.fromEntries(Object.entries(FLOWS).map(([file, { tells, silent }]) => [file, { postings: tells + (silent?.postings ?? 0), tells }]));
    expect(found).toEqual(expected);
  });
});
