/**
 * Readiness check for the contract step of #241 (products get a required
 * company_id, codes unique per company, and RLS). Read-only.
 *
 *   DATABASE_URL=... npm run products:tenant-check -w apps/api
 *   DATABASE_URL=... npm run products:tenant-check -w apps/api -- --json report.json
 *
 * Run it against a staging copy of production first, then against production
 * before the deploy that carries the contract step. It reports:
 *   - products with no company yet: stocked by more than one company, or with
 *     no plant and no creator to place them (the backfill leaves both NULL);
 *   - products whose owner differs from a company that stocks them: once
 *     products has RLS, that company could no longer see the product its stock
 *     rows point to.
 * Exit code 1 means the contract step must wait: fix each listed product
 * (split it into one per company, or reassign it) and run this again.
 */
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '@prisma/client';
import { config as loadEnv } from 'dotenv';
import { writeFileSync } from 'fs';
import { join } from 'path';

/** Examples listed per problem, so a large backlog stays readable. */
const EXAMPLES = 20;

type Example = { productId: string; productCode: string; ownerCompanyId: string | null; stockedBy: string[] };

export interface ProductTenantReport {
  products: number;
  withCompany: number;
  /** company_id NULL and stocked in plants of more than one company. */
  multiCompany: { count: number; examples: Example[] };
  /** company_id NULL, stocked by at most one company, but still not placed (e.g. no plant, creator has no shop). */
  unplaced: { count: number; examples: Example[] };
  /** company_id set, but stocked by another company too. */
  stockedByOthers: { count: number; examples: Example[] };
  ready: boolean;
}

type Raw = { product_id: string; product_code: string; company_id: string | null; stocked_by: string[] | null };
const example = (r: Raw): Example => ({ productId: r.product_id, productCode: r.product_code, ownerCompanyId: r.company_id, stockedBy: r.stocked_by ?? [] });

export async function productTenantReport(db: Pick<PrismaClient, '$queryRaw'>): Promise<ProductTenantReport> {
  // Which companies stock each product, through its plants' shops.
  const stocked = Prisma.sql`
    SELECT pp.product_id, array_agg(DISTINCT s.company_id::text ORDER BY s.company_id::text) AS companies
    FROM product_plants pp JOIN shops s ON s.id = pp.shop_id
    WHERE s.company_id IS NOT NULL
    GROUP BY pp.product_id`;
  const [totals] = await db.$queryRaw<{ products: bigint; with_company: bigint }[]>`
    SELECT count(*) AS products, count(company_id) AS with_company FROM products`;
  const problems = await db.$queryRaw<(Raw & { problem: 'multi' | 'unplaced' | 'others'; total: bigint })[]>`
    WITH stocked AS (${stocked}),
    classified AS (
      SELECT p.id AS product_id, p.product_code, p.company_id::text AS company_id, st.companies AS stocked_by,
        CASE
          WHEN p.company_id IS NULL AND coalesce(array_length(st.companies, 1), 0) > 1 THEN 'multi'
          WHEN p.company_id IS NULL THEN 'unplaced'
          WHEN EXISTS (SELECT 1 FROM unnest(st.companies) c WHERE c <> p.company_id::text) THEN 'others'
        END AS problem
      FROM products p LEFT JOIN stocked st ON st.product_id = p.id
    ),
    ranked AS (
      SELECT *, row_number() OVER (PARTITION BY problem ORDER BY product_code) AS n, count(*) OVER (PARTITION BY problem) AS total
      FROM classified WHERE problem IS NOT NULL
    )
    SELECT product_id, product_code, company_id, stocked_by, problem, total FROM ranked WHERE n <= ${EXAMPLES} ORDER BY problem, product_code`;

  const group = (problem: 'multi' | 'unplaced' | 'others') => {
    const rows = problems.filter((r) => r.problem === problem);
    return { count: rows.length ? Number(rows[0].total) : 0, examples: rows.map(example) };
  };
  const multiCompany = group('multi');
  const unplaced = group('unplaced');
  const stockedByOthers = group('others');
  return {
    products: Number(totals.products),
    withCompany: Number(totals.with_company),
    multiCompany,
    unplaced,
    stockedByOthers,
    ready: multiCompany.count + unplaced.count + stockedByOthers.count === 0,
  };
}

function print(r: ProductTenantReport) {
  console.log(`Products: ${r.products}; with a company: ${r.withCompany}; without: ${r.products - r.withCompany}`);
  const section = (title: string, advice: string, g: ProductTenantReport['multiCompany']) => {
    if (!g.count) return;
    console.log(`\n${title}: ${g.count}${g.count > g.examples.length ? ` (first ${g.examples.length})` : ''}. ${advice}`);
    for (const e of g.examples) console.log(`  ${e.productCode} (${e.productId}) owner ${e.ownerCompanyId ?? 'none'}, stocked by ${e.stockedBy.join(', ') || 'no one'}`);
  };
  section('Stocked by more than one company, no owner', 'Split into one product per company, or reassign the plants.', r.multiCompany);
  section('No owner yet', 'Re-run SELECT * FROM products_backfill_company_id(); for one stocked by a single company, else set company_id by hand or delete the product if unused.', r.unplaced);
  section('Owned by one company, stocked by another', 'Give the other company its own product, or move the plants.', r.stockedByOthers);
  console.log(r.ready ? '\nReady: the #241 contract step can be applied.' : '\nNot ready: fix the products above, then run this again.');
}

async function main() {
  // Like prisma.config.ts: apps/api/.env, with variables already set taking precedence.
  loadEnv({ path: join(__dirname, '..', '.env'), quiet: true });
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set');
  // Reads every tenant, so the session opts out of tenant RLS, as the seed does.
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL, options: '-c app.allow_unscoped_access=true' }),
  });
  try {
    const report = await productTenantReport(prisma);
    print(report);
    const i = process.argv.indexOf('--json');
    if (i >= 0 && process.argv[i + 1]) writeFileSync(process.argv[i + 1], JSON.stringify(report, null, 2));
    process.exitCode = report.ready ? 0 : 1;
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 2;
  });
}
