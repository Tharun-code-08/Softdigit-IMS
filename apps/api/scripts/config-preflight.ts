/**
 * Deploy preflight for configuration compatibility (E24 #202).
 *
 * Run it with the release you are about to deploy, against the database that
 * release will serve, before switching traffic:
 *
 *   DATABASE_URL=... npm run config:preflight -w apps/api
 *   DATABASE_URL=... npm run config:preflight -w apps/api -- --json preflight.json --strict
 *
 * It checks every company's active configuration and every workflow version
 * that runs or will run, using this release's snapshot migrations, module
 * registry and action/condition contracts. Exit code 1 means something stored
 * cannot be read or run by this release (with --strict, also anything degraded):
 * do not deploy until it is fixed, or the listed tenants will be affected.
 */
import 'reflect-metadata';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { config as loadEnv } from 'dotenv';
import { writeFileSync } from 'fs';
import { join } from 'path';
import { scanBlocksDeploy, scanCompatibility, type CompatibilityScan } from '../src/common/config/config-compatibility';
import { ActionRegistry } from '../src/common/workflow-engine/plugins/action-registry';
import { ConditionRegistry } from '../src/common/workflow-engine/plugins/condition-registry';
import { TriggerRegistry } from '../src/common/workflow-engine/plugins/trigger-registry';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function print(scan: CompatibilityScan) {
  const { release, summary } = scan;
  const schemas = release.configSchema;
  console.log(`Config preflight for release ${release.appVersion ?? '(APP_VERSION not set)'}: writes config schema ${schemas.writes}, reads ${schemas.readsFrom}-${schemas.readsTo}`);
  const counts = (c: Record<string, number>) => Object.entries(c).map(([k, v]) => `${v} ${k}`).join(', ');
  console.log(`  Companies: ${counts(summary.companies)}`);
  console.log(`  Workflow versions in use: ${counts(summary.workflows)}`);
  console.log(`  Published config versions by schema: ${JSON.stringify(summary.historicalVersionsBySchema)} (${summary.unreadableHistoricalVersions} not readable here)`);
  for (const c of scan.companies) {
    console.log(`\n[${c.status.toUpperCase()}] ${c.companyCode} ${c.companyName} (${c.companyId}) config v${c.version}, schema ${c.schemaVersion ?? '?'}, published by ${c.appVersion ?? 'an unrecorded release'}`);
    for (const i of c.issues) console.log(`    ${i.path}: ${i.message}`);
    if (c.remediation) console.log(`  -> ${c.remediation}`);
  }
  for (const w of scan.workflows) {
    console.log(`\n[${w.status.toUpperCase()}] workflow ${w.key} v${w.version} (${w.versionStatus}) for ${w.companyId ?? 'the system default'}, ${w.activeThreads} running thread(s)`);
    for (const i of w.issues) console.log(`    ${i.path}: ${i.message}`);
    if (w.remediation) console.log(`  -> ${w.remediation}`);
  }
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
    // Real actions are registered (never executed) so their contracts are checked.
    const unused = {} as never;
    const catalog = { actions: new ActionRegistry(unused, unused, unused), conditions: new ConditionRegistry(), triggers: new TriggerRegistry() };
    const scan = await scanCompatibility(prisma, catalog);
    print(scan);
    const json = arg('--json');
    if (json) writeFileSync(json, JSON.stringify(scan, null, 2));
    const blocked = scanBlocksDeploy(scan, process.argv.includes('--strict'));
    console.log(blocked ? '\nPreflight FAILED: fix the items above before deploying this release.' : '\nPreflight passed.');
    process.exitCode = blocked ? 1 : 0;
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 2;
});
