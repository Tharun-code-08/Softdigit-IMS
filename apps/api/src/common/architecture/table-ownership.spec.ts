import { existsSync, readdirSync, readFileSync, statSync } from 'fs';
import { join, relative, sep } from 'path';
import {
  CROSS_OWNER_WRITES,
  FOLDERS,
  LEDGER_READS_OUTSIDE_ACCOUNTING,
  LEDGER_TABLES,
  TABLE_OWNERS,
  TABLES,
  WRITES_ANY_TABLE,
  type TableOwner,
} from './table-ownership';

/**
 * One database schema, one owner per table (see table-ownership.ts and docs/architecture/table-ownership.md).
 * This spec reads the Prisma schema and the source, so it fails in the pull request that:
 *   - adds a table without naming its owner,
 *   - adds a folder that writes tables without naming its app,
 *   - makes a folder write another app's table,
 *   - reads the general ledger from outside modules/accounting.
 */

const SRC = join(__dirname, '..', '..');
const SCHEMA = join(SRC, '..', 'prisma', 'schema.prisma');

/**
 * How many (folder, table) writes across apps exist. It goes down as they are removed, and never up: the count is
 * pinned, so removing a write lowers this number in the same change, and a higher number stands out in review.
 */
const CROSS_OWNER_WRITE_LIMIT = 32;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return name.endsWith('.ts') && !name.endsWith('.spec.ts') && !name.endsWith('.d.ts') ? [path] : [];
  });
}

/** `modules/<name>` or `common/<name>` for a file below one; the first path segment for anything else. */
function folderOf(file: string): string {
  const parts = file.split('/');
  return (parts[0] === 'modules' || parts[0] === 'common') && parts.length > 2 ? `${parts[0]}/${parts[1]}` : parts[0];
}

/** Model name to table name, from the Prisma schema. */
function schemaModels(): Map<string, string> {
  const schema = readFileSync(SCHEMA, 'utf8');
  const models = new Map<string, string>();
  for (const match of schema.matchAll(/^model\s+(\w+)\s*\{([\s\S]*?)^\}/gm)) {
    const mapped = /@@map\("([^"]+)"\)/.exec(match[2]);
    models.set(match[1], mapped ? mapped[1] : match[1]);
  }
  return models;
}

const WRITE = /\.(\w+)\s*\.\s*(?:create|createMany|createManyAndReturn|update|updateMany|upsert|delete|deleteMany)\s*\(/g;
// SQL that names a table: INSERT INTO t, DELETE FROM t, UPDATE t SET (with or without an alias).
const RAW_WRITE =
  /\b(?:INSERT\s+INTO|DELETE\s+FROM)\s+"?([a-z_][a-z0-9_]*)"?|\bUPDATE\s+(?:ONLY\s+)?"?([a-z_][a-z0-9_]*)"?(?:\s+(?:AS\s+)?\w+)?\s+SET\b/gi;
const READ = /\.(\w+)\s*\.\s*(?:findMany|findFirst|findFirstOrThrow|findUnique|findUniqueOrThrow|aggregate|groupBy|count)\s*\(/g;
const RAW_READ = /\b(?:FROM|JOIN)\s+"?([a-z_][a-z0-9_]*)"?/gi;

const accessorOf = (model: string) => model[0].toLowerCase() + model.slice(1);
const sorted = (values: Iterable<string>) => [...values].sort();

describe('table ownership', () => {
  const models = schemaModels();
  const modelByAccessor = new Map([...models.keys()].map((model) => [accessorOf(model), model]));
  const modelByTable = new Map([...models].map(([model, table]) => [table, model]));

  const ownerOfTable = new Map<string, TableOwner>();
  for (const owner of TABLE_OWNERS) for (const model of TABLES[owner]) ownerOfTable.set(model, owner);
  const ownerOfFolder = new Map<string, TableOwner>();
  for (const owner of TABLE_OWNERS) for (const folder of FOLDERS[owner]) ownerOfFolder.set(folder, owner);

  const files = sourceFiles(SRC).map((path) => ({
    file: relative(SRC, path).split(sep).join('/'),
    text: readFileSync(path, 'utf8'),
  }));

  /** The models a source text touches, through the Prisma client or through SQL that names the table. */
  function modelsIn(text: string, client: RegExp, raw: RegExp): Set<string> {
    const found = new Set<string>();
    for (const match of text.matchAll(client)) {
      const model = modelByAccessor.get(match[1]);
      if (model) found.add(model);
    }
    for (const match of text.matchAll(raw)) {
      const model = modelByTable.get(match[1] ?? match[2]);
      if (model) found.add(model);
    }
    return found;
  }

  /** folder -> the models it writes. */
  const writes = new Map<string, Set<string>>();
  for (const { file, text } of files) {
    const folder = folderOf(file);
    for (const model of modelsIn(text, WRITE, RAW_WRITE)) {
      if (!writes.has(folder)) writes.set(folder, new Set());
      writes.get(folder)!.add(model);
    }
  }

  it('reads the schema and finds the writes', () => {
    expect(models.size).toBeGreaterThan(300);
    expect(writes.size).toBeGreaterThan(60);
    expect(writes.get('modules/invoices')).toContain('InvoiceHeader');
  });

  it('gives every table exactly one owner', () => {
    const listed = TABLE_OWNERS.flatMap((owner) => [...TABLES[owner]]);
    const twice = listed.filter((model, index) => listed.indexOf(model) !== index);
    expect(twice).toEqual([]);
    // A model that is missing here is a new table: add it under its owner in TABLES.
    expect(sorted(models.keys()).filter((model) => !ownerOfTable.has(model))).toEqual([]);
    // A name that is not a model was renamed or dropped: remove it from TABLES.
    expect(sorted(listed).filter((model) => !models.has(model))).toEqual([]);
  });

  it('gives every folder that writes a table one app', () => {
    const listed = TABLE_OWNERS.flatMap((owner) => [...FOLDERS[owner]]);
    const twice = listed.filter((folder, index) => listed.indexOf(folder) !== index);
    expect(twice).toEqual([]);
    // A folder that is missing here writes tables and has no app yet: add it under its app in FOLDERS.
    expect(sorted(writes.keys()).filter((folder) => !ownerOfFolder.has(folder))).toEqual([]);
    // A folder that no longer exists was moved or removed: update FOLDERS (and WRITES_ANY_TABLE).
    expect([...listed, ...Object.keys(WRITES_ANY_TABLE)].filter((folder) => !existsSync(join(SRC, folder)))).toEqual([]);
    expect(Object.keys(WRITES_ANY_TABLE).filter((folder) => !ownerOfFolder.has(folder))).toEqual([]);
  });

  it('lets a folder write only the tables of its own app, and the shared ones', () => {
    const actual: string[] = [];
    for (const [folder, written] of writes) {
      if (folder in WRITES_ANY_TABLE) continue;
      for (const model of written) {
        const owner = ownerOfTable.get(model);
        if (owner === 'shared' || owner === ownerOfFolder.get(folder)) continue;
        actual.push(`${folder} -> ${model}`);
      }
    }
    const known = CROSS_OWNER_WRITES.flatMap((entry) => entry.tables.map((model) => `${entry.folder} -> ${model}`));
    // More on the left: a folder now writes another app's table. Go through the owner's service or an event it
    // handles instead. More on the right: the write is gone, so delete its entry from CROSS_OWNER_WRITES.
    expect(sorted(actual)).toEqual(sorted(known));
    expect(known.length).toBe(CROSS_OWNER_WRITE_LIMIT);
    expect(CROSS_OWNER_WRITES.filter((entry) => !entry.why.trim())).toEqual([]);
  });

  it('reads the general ledger only inside modules/accounting', () => {
    const ledger = new Set<string>(LEDGER_TABLES);
    expect(LEDGER_TABLES.filter((model) => ownerOfTable.get(model) !== 'accounting')).toEqual([]);

    const actual: string[] = [];
    for (const { file, text } of files) {
      if (file.startsWith('modules/accounting/')) continue;
      for (const model of modelsIn(text, READ, RAW_READ)) {
        if (ledger.has(model)) actual.push(`${file} -> ${model}`);
      }
    }
    const known = LEDGER_READS_OUTSIDE_ACCOUNTING.flatMap((entry) => entry.tables.map((model) => `${entry.file} -> ${model}`));
    // More on the left: a new ledger read outside accounting. Ask an accounting service for the figure.
    // More on the right: the read is gone, so delete its entry from LEDGER_READS_OUTSIDE_ACCOUNTING.
    expect(sorted(actual)).toEqual(sorted(known));
  });
});
