import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaClient, type PayLineEndReason, type Prisma } from '@prisma/client';
import { formatDay, replayPayLines, type PayLineEntry } from '../src/modules/payroll/pay-lines';
import { createPgAdapter } from '../src/prisma/pg-adapter';
import { E2E_DB_ENABLED } from './helpers/e2e-bootstrap';

const MIGRATION = join(__dirname, '../prisma/migrations/20270703000000_hr_payroll_fixes/migration.sql');

/** The tables as the release before the migration had them, with only the columns the migration uses. */
const OLD_TABLES = `
  CREATE TYPE "PayType" AS ENUM ('MONTHLY', 'HOURLY');
  CREATE TABLE payroll_runs (id uuid);
  CREATE TABLE employees (id uuid PRIMARY KEY, company_id uuid, user_id uuid, pay_type "PayType" NOT NULL, CONSTRAINT employees_user_id_key UNIQUE (user_id));
  CREATE TABLE payslip_lines (id uuid, payslip_id uuid, component_id uuid, name text, created_at timestamptz);
  CREATE TABLE tenant_regional_settings (company_id uuid, time_zone text);
  CREATE TABLE salary_components (id uuid PRIMARY KEY, company_id uuid, is_active boolean, updated_at timestamptz);
  CREATE TABLE employee_salary_structure_lines (id uuid PRIMARY KEY, company_id uuid, employee_id uuid, component_id uuid,
    amount numeric(14, 2), effective_from date, created_at timestamptz, superseded_at timestamptz);
  CREATE UNIQUE INDEX employee_salary_structure_lines_employee_id_component_id_ef_key
    ON employee_salary_structure_lines (employee_id, component_id, effective_from);`;

type OldLine = { from: string; typed: string; ended?: string };
type Converted = PayLineEntry & { caseName: string; amount: number; effectiveTo: Date | null; endReason: PayLineEndReason | null; payType: string };

/** An instant, given as "2026-10-10 10:00" in India. */
const india = (at: string) => new Date(`${at.replace(' ', 'T')}+05:30`);

/** One company, employee and component per case, in the old release's tables. */
class OldCompany {
  readonly names = new Map<string, string>();
  private rows: Record<string, object[]> = { employees: [], tenant_regional_settings: [], salary_components: [], employee_salary_structure_lines: [] };

  add(name: string, lines: OldLine[], { offAt, zone, payType = 'MONTHLY' }: { offAt?: string; zone?: string; payType?: string } = {}) {
    const [company_id, employee_id, component_id] = [randomUUID(), randomUUID(), randomUUID()];
    this.names.set(employee_id, name);
    this.rows.employees.push({ id: employee_id, company_id, pay_type: payType });
    if (zone) this.rows.tenant_regional_settings.push({ company_id, time_zone: zone });
    this.rows.salary_components.push({ id: component_id, company_id, is_active: !offAt, updated_at: offAt ? india(offAt) : new Date() });
    lines.forEach((line, index) =>
      this.rows.employee_salary_structure_lines.push({
        id: randomUUID(), company_id, employee_id, component_id, amount: index + 1, effective_from: line.from,
        created_at: india(line.typed), superseded_at: line.ended ? india(line.ended) : null,
      }),
    );
  }

  async convert(tx: Prisma.TransactionClient): Promise<Converted[]> {
    for (const [table, rows] of Object.entries(this.rows)) {
      await tx.$executeRawUnsafe(`INSERT INTO ${table} SELECT * FROM jsonb_populate_recordset(NULL::${table}, $1::jsonb)`, JSON.stringify(rows));
    }
    await runScript(tx, readFileSync(MIGRATION, 'utf8'));
    const lines = await tx.$queryRawUnsafe<(Converted & { employeeId: string })[]>(`
      SELECT id, employee_id AS "employeeId", amount::int AS amount, effective_from AS "effectiveFrom", created_at AS "createdAt", typed_on AS "typedOn",
             ended_on AS "endedOn", ended_at AS "endedAt", voided_at AS "voidedAt",
             effective_to AS "effectiveTo", end_reason::text AS "endReason", pay_type::text AS "payType"
      FROM employee_salary_structure_lines ORDER BY employee_id, amount`);
    // The new rules must read the same ends out of the converted entries.
    for (const [employeeId, caseName] of this.names) {
      const own = lines.filter((line) => line.employeeId === employeeId);
      own.forEach((line) => (line.caseName = caseName));
      expect({ caseName, ends: outcome(own, replay(own)) }).toEqual({ caseName, ends: outcome(own) });
    }
    return lines;
  }
}

const replay = (lines: Converted[]) => replayPayLines(lines);

/** Each line in the order it was typed: 'last day reason', 'open' or 'CORRECTED'. */
function outcome(lines: Converted[], ends?: ReturnType<typeof replayPayLines>) {
  return lines.map((line) => {
    const { effectiveTo, endReason } = ends?.get(line.id) ?? line;
    return effectiveTo ? `${formatDay(effectiveTo)} ${endReason}` : (endReason ?? 'open');
  });
}

/** Runs a script of many statements on the transaction's own connection. */
const runScript = (tx: Prisma.TransactionClient, sql: string) =>
  tx.$executeRawUnsafe(`DO $run$ BEGIN EXECUTE $script$${sql}$script$; END $run$`);

/**
 * What the release before the migration stored, converted by the real migration in a schema of its own. Everything is
 * rolled back.
 */
describe('HR and payroll: converting existing pay (e2e)', () => {
  let prisma: PrismaClient;
  jest.setTimeout(120_000);

  beforeAll(() => {
    if (E2E_DB_ENABLED) prisma = new PrismaClient({ adapter: createPgAdapter() });
  });
  afterAll(async () => {
    await prisma?.$disconnect();
  });

  async function inOldSchema(work: (tx: Prisma.TransactionClient) => Promise<void>) {
    const done = new Error('done');
    await prisma
      .$transaction(
        async (tx) => {
          const schema = `conversion_${randomUUID().replace(/-/g, '')}`;
          await tx.$executeRawUnsafe(`CREATE SCHEMA ${schema}`);
          await tx.$executeRawUnsafe(`SET LOCAL search_path TO ${schema}`);
          await runScript(tx, OLD_TABLES);
          await work(tx);
          throw done;
        },
        { timeout: 60_000 },
      )
      .catch((error: unknown) => {
        if (error !== done) throw error;
      });
  }

  it('works out when each old line ended, and why', async () => {
    if (!E2E_DB_ENABLED) return;
    await inOldSchema(async (tx) => {
      const old = new OldCompany();
      const expected: Record<string, string[]> = {};
      const add = (name: string, lines: OldLine[], ends: string[], options?: Parameters<OldCompany['add']>[2]) => {
        old.add(name, lines, options);
        expected[name] = ends;
      };
      const january = (ended?: string) => ({ from: '2026-01-01', typed: '2026-01-01 10:00', ended });

      add('a raise', [january('2026-10-10 10:00'), { from: '2026-12-01', typed: '2026-10-10 10:00' }], ['2026-11-30 REPLACED', 'open']);
      add('a raise typed again with an earlier start', [
        january('2026-10-10 10:00'),
        { from: '2026-12-01', typed: '2026-10-10 10:00', ended: '2026-10-12 10:00' },
        { from: '2026-11-15', typed: '2026-10-12 10:00' },
      ], ['2026-11-14 REPLACED', 'CORRECTED', 'open']);
      add('a raise typed again one day earlier', [
        january('2026-10-02 10:00'),
        { from: '2026-10-20', typed: '2026-10-02 10:00', ended: '2026-10-05 10:00' },
        { from: '2026-10-19', typed: '2026-10-05 10:00' },
      ], ['2026-10-18 REPLACED', 'CORRECTED', 'open']);
      add('a planned raise removed before it started', [
        january('2026-10-10 10:00'),
        { from: '2027-02-01', typed: '2026-10-10 10:00', ended: '2026-10-12 10:00' },
      ], ['open', 'CORRECTED']);
      add('a planned raise, corrected by one that was removed before it started', [
        january('2026-10-10 10:00'),
        { from: '2027-02-01', typed: '2026-10-10 10:00', ended: '2026-10-12 10:00' },
        { from: '2027-01-01', typed: '2026-10-12 10:00', ended: '2026-10-14 10:00' },
      ], ['2027-01-31 REPLACED', 'open', 'CORRECTED']);
      add('a planned raise followed by a later one', [
        january('2026-10-10 10:00'),
        { from: '2026-12-01', typed: '2026-10-10 10:00', ended: '2026-10-12 10:00' },
        { from: '2027-01-01', typed: '2026-10-12 10:00' },
      ], ['2026-11-30 REPLACED', '2026-12-31 REPLACED', 'open']);
      add('removed, typed again later', [january('2026-05-31 10:00'), { from: '2026-08-01', typed: '2026-07-20 10:00' }], ['2026-05-31 REMOVED', 'open']);
      add('removed, typed again with an earlier start', [january('2026-12-10 10:00'), { from: '2026-12-05', typed: '2026-12-12 10:00' }], ['2026-12-04 REPLACED', 'open']);
      add('a back-dated correction', [
        january('2026-12-10 10:00'),
        { from: '2026-12-10', typed: '2026-12-10 10:00', ended: '2026-12-11 10:00' },
        { from: '2026-12-01', typed: '2026-12-11 10:00' },
      ], ['2026-11-30 REPLACED', 'CORRECTED', 'open']);
      // 01:30 in India is still the day before in UTC.
      add('removed just after midnight', [january('2026-06-20 01:30')], ['2026-06-20 REMOVED']);
      add('removed, company in another time zone', [january('2026-06-20 01:30')], ['2026-06-19 REMOVED'], { zone: 'Europe/London' });
      add('removed, unknown time zone', [january('2026-06-20 01:30')], ['2026-06-20 REMOVED'], { zone: 'Not/AZone' });
      add('hourly', [january()], ['open'], { payType: 'HOURLY' });
      add('component off', [january('2026-04-01 10:00'), { from: '2026-06-01', typed: '2026-04-01 10:00' }], ['2026-04-15 REMOVED', 'CORRECTED'], { offAt: '2026-04-15 10:00' });
      add('component off after a removal', [january('2026-04-01 10:00')], ['2026-04-01 REMOVED'], { offAt: '2026-04-15 10:00' });
      add('component off before the line was typed', [{ from: '2026-04-01', typed: '2026-05-01 10:00' }], ['2026-04-15 REMOVED'], { offAt: '2026-04-15 10:00' });
      add('component off, with a correction before', [
        { from: '2026-02-10', typed: '2026-02-10 10:00', ended: '2026-02-11 10:00' },
        { from: '2026-02-01', typed: '2026-02-11 10:00' },
      ], ['CORRECTED', '2026-04-15 REMOVED'], { offAt: '2026-04-15 10:00' });

      const lines = await old.convert(tx);
      const linesOf = (name: string) => lines.filter((line) => line.caseName === name);
      expect(Object.fromEntries(Object.keys(expected).map((name) => [name, outcome(linesOf(name))]))).toEqual(expected);
      expect(lines.filter((line) => line.payType === 'HOURLY').map((line) => line.caseName)).toEqual(['hourly']);

      // Taking out the last entry of a converted history still brings back what was there before.
      const afterMistake = (name: string) => {
        const own = linesOf(name).map((line) => ({ ...line }));
        own[own.length - 1].voidedAt = new Date();
        return outcome(own, replay(own));
      };
      expect(afterMistake('a back-dated correction')).toEqual(['2026-12-09 REPLACED', 'open', 'CORRECTED']);
      expect(afterMistake('removed, typed again with an earlier start')).toEqual(['2026-12-10 REMOVED', 'CORRECTED']);
      expect(afterMistake('component off, with a correction before')).toEqual(['2026-04-15 REMOVED', 'CORRECTED']);

      // The release before cannot half-end a line, nor type one without a pay type.
      const refused = async (sql: string) => {
        await tx.$executeRawUnsafe('SAVEPOINT old_write');
        await expect(tx.$executeRawUnsafe(sql)).rejects.toThrow(/check constraint|not-null|null value/i);
        await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT old_write');
      };
      await refused('UPDATE employee_salary_structure_lines SET superseded_at = now() WHERE superseded_at IS NULL');
      await refused("INSERT INTO employee_salary_structure_lines (id, effective_from, created_at) VALUES (gen_random_uuid(), '2027-01-01', now())");
    });
  });

  it('agrees with the new rules on any history the release before could store', async () => {
    if (!E2E_DB_ENABLED) return;
    let seed = 7;
    const random = (below: number) => {
      seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
      return Math.floor((seed / 0x80000000) * below);
    };
    const day = (index: number) => new Date(Date.UTC(2026, 0, 1 + index)).toISOString().slice(0, 10);
    await inOldSchema(async (tx) => {
      const old = new OldCompany();
      for (let index = 0; index < 400; index += 1) {
        const lines: OldLine[] = [];
        let today = 20;
        const steps = 1 + random(8);
        for (let step = 0; step < steps; step += 1) {
          today += random(6);
          const at = `${day(today)} ${String(step + 10)}:00`;
          const open = lines.find((line) => !line.ended);
          if (open && random(4) === 0) {
            open.ended = at;
            continue;
          }
          const from = day(random(70));
          // The old unique rule refused a start date that was used before.
          if (lines.some((line) => line.from === from)) continue;
          if (open) open.ended = at;
          lines.push({ from, typed: at });
        }
        old.add(`history ${index}`, lines, random(4) === 0 ? { offAt: `${day(today + random(5))} 23:00` } : {});
      }
      const lines = await old.convert(tx);
      expect(lines.length).toBeGreaterThan(800);
      const ended = new Set(lines.map((line) => line.endReason));
      expect(ended).toEqual(new Set([null, 'REPLACED', 'CORRECTED', 'REMOVED']));
      // The live lines of one employee never share a day.
      for (const name of old.names.values()) {
        const live = lines
          .filter((line) => line.caseName === name && line.endReason !== 'CORRECTED')
          .sort((a, b) => a.effectiveFrom.getTime() - b.effectiveFrom.getTime());
        const shared = live.filter((line, index) => live[index + 1] && (!line.effectiveTo || line.effectiveTo >= live[index + 1].effectiveFrom));
        expect({ name, shared }).toEqual({ name, shared: [] });
      }
    });
  });

  it('knows which payslip lines were typed', async () => {
    if (!E2E_DB_ENABLED) return;
    await inOldSchema(async (tx) => {
      const [slip, component] = [randomUUID(), randomUUID()];
      const line = (name: string, component_id: string | null, at: string) => ({ id: randomUUID(), payslip_id: slip, component_id, name, created_at: india(at) });
      const rows = [
        line('Basic pay', component, '2026-12-20 10:00'),
        line('House allowance', randomUUID(), '2026-12-20 10:00'),
        line('Bonus with a component', component, '2026-12-20 11:00'),
        line('Advance', null, '2026-12-20 11:01'),
      ];
      await tx.$executeRawUnsafe('INSERT INTO payslip_lines SELECT * FROM jsonb_populate_recordset(NULL::payslip_lines, $1::jsonb)', JSON.stringify(rows));
      await runScript(tx, readFileSync(MIGRATION, 'utf8'));
      const typed = await tx.$queryRawUnsafe<{ name: string }[]>('SELECT name FROM payslip_lines WHERE is_manual ORDER BY created_at');
      expect(typed.map((row) => row.name)).toEqual(['Bonus with a component', 'Advance']);
    });
  });
});
