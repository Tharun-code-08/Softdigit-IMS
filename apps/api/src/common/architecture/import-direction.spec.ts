import { existsSync, readdirSync, readFileSync, statSync } from 'fs';
import { join, posix, relative, sep } from 'path';
import { FOLDERS, TABLE_OWNERS, type TableOwner } from './table-ownership';

/**
 * Which way imports may go between the apps (see table-ownership.ts and docs/architecture/table-ownership.md).
 *
 * Inventory code does not import Accounting or Compliance code. When a stock or sales document needs the books, it
 * says what happened through a port in `common/` (`common/ledger-port`), and Accounting provides the other side.
 * The rule follows the ownership list, not the path: a folder owned by Inventory may not import any folder that
 * `FOLDERS` gives to Accounting or Compliance, however it is reached (`returns -> supplier-bills` counts).
 *
 * Only Inventory is checked as the importing side, and only non-spec source: `data-import` (admin) and
 * `integrations/razorpay` also import accounting code, and are out of scope for this rule on purpose.
 *
 * This spec fails in the pull request that adds such an import, and in the one that removes one without
 * deleting its line from `ALLOWED`.
 */

const SRC = join(__dirname, '..', '..');

/** Apps whose code Inventory may not import. */
const FORBIDDEN_TARGETS: readonly TableOwner[] = ['accounting', 'compliance'];

/**
 * The imports that exist today: the importing file, then what it imports (resolved, without extension). This list
 * may only shrink. Remove an entry in the change that removes the import; a new entry needs the same review as a
 * new dependency between apps.
 *
 * What is left is the counter sale and the returns, which still *create* accounting documents (invoice, receipt,
 * credit note, e-invoice request) inside their own transaction, and the two modules that wire it up.
 */
const ALLOWED: Readonly<Record<string, readonly string[]>> = {
  'modules/landed-cost/landed-cost.module.ts': ['modules/accounting/posting/accounting-posting.module'],
  'modules/pos/pos-day-summary.service.ts': ['modules/compliance/gst/gst-registers.service', 'modules/store-closing/day-takings'],
  'modules/pos/pos-shifts.service.ts': ['modules/store-closing/day-takings'],
  'modules/pos/pos.module.ts': ['modules/accounting/accounting.module'],
  'modules/pos/pos.service.ts': [
    'modules/accounting/posting/document-voucher.service',
    'modules/accounting/posting/einvoice-request.service',
    'modules/accounting/posting/sales-lines',
    'modules/invoices/invoice-created-event',
  ],
  'modules/returns/returns.service.ts': [
    'modules/accounting/deferred/deferred.service',
    'modules/accounting/dimensions/dimension-rules',
    'modules/accounting/posting/document-fx',
    'modules/accounting/posting/document-voucher.service',
    'modules/accounting/posting/einvoice-request.service',
    'modules/accounting/posting/sales-lines',
    'modules/invoices/invoice-paid.event',
    'modules/supplier-bills/supplier-return-lines',
  ],
  'modules/stock/stock.module.ts': ['modules/accounting/posting/accounting-posting.module'],
};

/** `import x from '..'`, `export * from '..'`, `import('..')`, `require('..')` and `import '..'`. */
const SPECIFIER = /(?:\bfrom|\bimport\s*\(|\brequire\s*\()\s*['"]([^'"]+)['"]|^\s*import\s+['"]([^'"]+)['"]/gm;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return name.endsWith('.ts') && !name.endsWith('.spec.ts') && !name.endsWith('.d.ts') ? [path] : [];
  });
}

/**
 * The folder an import lands in: `modules/<name>` or `common/<name>`, or the first segment for anything else.
 * A bare folder import (`../invoices`, resolved to `modules/invoices`) is the folder itself.
 */
function folderOfTarget(target: string): string {
  const parts = target.split('/');
  return (parts[0] === 'modules' || parts[0] === 'common') && parts.length >= 2 ? `${parts[0]}/${parts[1]}` : parts[0];
}

/** A specifier as a path under src (no extension), or null for a package import. */
function resolveSpecifier(fromFile: string, specifier: string): string | null {
  if (specifier.startsWith('@/')) return posix.normalize(specifier.slice(2));
  if (specifier.startsWith('.')) return posix.normalize(posix.join(posix.dirname(fromFile), specifier));
  return null;
}

describe('import direction between apps', () => {
  const ownerOfFolder = new Map<string, TableOwner>();
  for (const owner of TABLE_OWNERS) for (const folder of FOLDERS[owner]) ownerOfFolder.set(folder, owner);

  const files = sourceFiles(SRC).map((path) => ({
    file: relative(SRC, path).split(sep).join('/'),
    text: readFileSync(path, 'utf8'),
  }));

  function importsOf(file: string, text: string): string[] {
    const targets: string[] = [];
    for (const match of text.matchAll(SPECIFIER)) {
      const target = resolveSpecifier(file, match[1] ?? match[2]);
      if (target) targets.push(target);
    }
    return targets;
  }

  it('resolves a specifier to the folder it lands in', () => {
    expect(resolveSpecifier('modules/pos/pos.service.ts', '../accounting/posting/sales-lines')).toBe('modules/accounting/posting/sales-lines');
    expect(resolveSpecifier('modules/pos/pos.service.ts', '@/common/utils/money')).toBe('common/utils/money');
    expect(resolveSpecifier('modules/pos/pos.service.ts', '@nestjs/common')).toBeNull();
    expect(folderOfTarget('modules/accounting/posting/sales-lines')).toBe('modules/accounting');
    expect(folderOfTarget('modules/invoices')).toBe('modules/invoices');
    expect(folderOfTarget('common/utils/money')).toBe('common/utils');
    expect(folderOfTarget('prisma/prisma.service')).toBe('prisma');
  });

  it('knows its allowed imports exist', () => {
    // A listed file or import that is gone was moved or removed: delete its line from ALLOWED.
    const listed = Object.entries(ALLOWED).flatMap(([file, targets]) => [file, ...targets.map((t) => `${t}.ts`)]);
    expect(listed.filter((path) => !existsSync(join(SRC, path)) && !existsSync(join(SRC, path.replace(/\.ts$/, ''), 'index.ts')))).toEqual([]);
  });

  it('keeps Inventory from importing Accounting or Compliance, beyond the pinned list', () => {
    const inventory = files.filter(({ file }) => ownerOfFolder.get(folderOfTarget(file)) === 'inventory');
    expect(inventory.length).toBeGreaterThan(150);

    const actual: string[] = [];
    for (const { file, text } of inventory) {
      for (const target of importsOf(file, text)) {
        const owner = ownerOfFolder.get(folderOfTarget(target));
        if (owner && FORBIDDEN_TARGETS.includes(owner)) actual.push(`${file} -> ${target}`);
      }
    }
    const known = Object.entries(ALLOWED).flatMap(([file, targets]) => targets.map((target) => `${file} -> ${target}`));
    // More on the left: an Inventory file now imports accounting or compliance code. Announce it through a port
    // in `common/` (see `common/ledger-port`) and let Accounting implement it.
    // More on the right: the import is gone, so delete its entry from ALLOWED.
    expect([...new Set(actual)].sort()).toEqual([...known].sort());
  });

  it('keeps the ledger port neutral: it imports only packages and common code', () => {
    const port = files.filter(({ file }) => file.startsWith('common/ledger-port/'));
    expect(port.length).toBeGreaterThanOrEqual(2);
    const outside = port.flatMap(({ file, text }) => importsOf(file, text).filter((target) => !target.startsWith('common/')).map((target) => `${file} -> ${target}`));
    // The port is the one place both sides may meet, so it may not name either of them.
    expect(outside).toEqual([]);
  });
});
