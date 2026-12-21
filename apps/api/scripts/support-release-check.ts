import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';

/**
 * The support release's gate, executable instead of a checklist paragraph: read-only queries against whatever
 * DATABASE_URL is set — the restored isolated copy for the rehearsal, production for the deploy evidence.
 *
 *   npm run release:check -- history   # before anything: the renamed batch must be unrecorded, no unexpected support migrations
 *   npm run release:check -- pre       # the rehearsal copy: history checks, plus none of the new objects exist yet
 *   npm run release:check -- post      # after deploy: recorded, present, RLS-locked, seeded
 *
 * Every query in here is a SELECT. It never writes, never locks anything beyond its own reads, and never changes state.
 */

type Check = { name: string; pass: boolean; detail: string };

const NEW_NAMES = [
  '20261221090000_support_teams_escalation',
  '20261221091000_support_help_kb',
  '20261221092000_support_thread_memory',
  '20261221093000_support_agent_timeout',
  '20261221094000_support_feedback_root_cause',
  '20261221095000_support_help_embeddings',
  '20261221101000_support_incident_clusters',
];

/** Support-named migrations that were in the release history BEFORE this batch; anything else support-named is unexpected. */
const KNOWN_SUPPORT_HISTORY = [
  '20261106110000_controlled_support_access',
  '20261106113000_support_session_actions_append_only',
  '20261106150000_support_access_purpose',
  '20270224000000_support_center',
  '20270501000000_support_read_marker',
  '20270515000000_support_reply_alert',
];

const NEW_TABLES = [
  'support_teams',
  'support_routing_rules',
  'support_escalations',
  'support_help_articles',
  'support_help_article_revisions',
  'support_thread_memory',
  'support_incidents',
];

/** table → the policy the migration created; FORCE ROW LEVEL SECURITY is expected on every one. */
const EXPECTED_RLS: Record<string, string> = {
  support_escalations: 'rls_support_escalations_company',
  support_thread_memory: 'rls_support_thread_memory_company',
  support_teams: 'rls_support_teams_system',
  support_routing_rules: 'rls_support_routing_rules_system',
  support_help_articles: 'rls_support_help_articles_system',
  support_help_article_revisions: 'rls_support_help_article_revisions_system',
  support_incidents: 'rls_support_incidents_system',
};

const NEW_COLUMNS: Array<{ table: string; column: string }> = [
  { table: 'support_conversations', column: 'team_id' },
  { table: 'support_conversations', column: 'idle_notified_at' },
  { table: 'support_conversations', column: 'bot_was_right' },
  { table: 'support_conversations', column: 'root_cause' },
  { table: 'support_messages', column: 'helpful' },
  { table: 'support_messages', column: 'feedback_note' },
  { table: 'support_escalations', column: 'incident_id' },
  { table: 'support_help_articles', column: 'embedding' },
];

const NEW_ENUMS = ['SupportHelpStatus', 'SupportIncidentStatus'];

const main = async (): Promise<void> => {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set (point it at the isolated copy for pre, production for history/post).');
  const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL, options: '-c app.allow_unscoped_access=true' });
  const prisma = new PrismaClient({ adapter });
  const checks: Check[] = [];
  const add = (name: string, pass: boolean, detail: string): void => {
    checks.push({ name, pass, detail });
    console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  };

  const historyRows = (await prisma.$queryRaw<Array<{ migration_name: string; finished_at: Date | null }>>`
    SELECT migration_name, finished_at FROM _prisma_migrations ORDER BY migration_name`) satisfies Array<{ migration_name: string; finished_at: Date | null }>;
  const names = historyRows.map((row) => row.migration_name);

  if (process.argv[2] === 'history' || process.argv[2] === 'pre') {
    for (const name of NEW_NAMES) add(`history: ${name} not recorded`, !names.includes(name), names.includes(name) ? 'already applied — this batch is deployed (or under an old name)' : '');
    const recorded21 = names.filter((name) => name.startsWith('20261221'));
    add('history: no 2026-12-21 rows', recorded21.length === 0, recorded21.join(', '));
    const unexpectedSupport = names.filter((name) => name.toLowerCase().includes('support') && !KNOWN_SUPPORT_HISTORY.includes(name) && !NEW_NAMES.includes(name));
    add('history: no unexpected support migrations', unexpectedSupport.length === 0, unexpectedSupport.join(', '));
  }
  if (process.argv[2] === 'post') {
    for (const name of NEW_NAMES) {
      const row = historyRows.find((entry) => entry.migration_name === name);
      add(`post: ${name} applied`, Boolean(row?.finished_at), row ? (row.finished_at ? `finished ${row.finished_at.toISOString()}` : 'not finished') : 'missing');
    }
  }

  if (process.argv[2] === 'pre') {
    const exists = (await prisma.$queryRaw<Array<{ tablename: string }>>`
      SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename = ANY(${NEW_TABLES}::text[])`).map((row) => row.tablename);
    add('pre: no new support tables exist', exists.length === 0, exists.join(', '));
  }

  if (process.argv[2] === 'post') {
    const found = (await prisma.$queryRaw<Array<{ tablename: string; rowsecurity: boolean; forcerowsecurity: boolean }>>`
      SELECT tablename, rowsecurity, forcerowsecurity
      FROM pg_tables WHERE schemaname = 'public' AND tablename = ANY(${NEW_TABLES}::text[])`);
    for (const table of NEW_TABLES) {
      const row = found.find((entry) => entry.tablename === table);
      add(`post: table ${table}`, Boolean(row), row ? '' : 'missing');
      if (row) add(`post: RLS forced on ${table}`, row.rowsecurity && row.forcerowsecurity, `rowsecurity=${row.rowsecurity} forced=${row.forcerowsecurity}`);
      const policy = EXPECTED_RLS[table] ?? '';
      const policies = (await prisma.$queryRaw<Array<{ policyname: string }>>`
        SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = ${table} AND policyname = ${policy}`);
      add(`post: policy ${policy} on ${table}`, policies.length > 0, policies.length > 0 ? '' : 'missing');
    }
    const pairs = NEW_COLUMNS.map((entry) => `${entry.table}.${entry.column}`);
    const columns = (await prisma.$queryRaw<Array<{ qualified: string }>>`
      SELECT table_name || '.' || column_name AS qualified FROM information_schema.columns
      WHERE table_schema = 'public' AND (table_name || '.' || column_name) = ANY(${pairs}::text[])`);
    for (const { table, column } of NEW_COLUMNS) {
      const qualified = `${table}.${column}`;
      add(`post: column ${qualified}`, columns.some((row) => row.qualified === qualified), columns.some((row) => row.qualified === qualified) ? '' : 'missing');
    }
    const enums = (await prisma.$queryRaw<Array<{ typname: string }>>`
      SELECT typname FROM pg_type WHERE typname = ANY(${NEW_ENUMS}::text[])`);
    for (const name of NEW_ENUMS) add(`post: enum ${name}`, enums.some((row) => row.typname === name), enums.some((row) => row.typname === name) ? '' : 'missing');

    const [teams, helpArticles, helpPublished, rules] = await Promise.all([
      prisma.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM support_teams`,
      prisma.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM support_help_articles WHERE status = 'PUBLISHED'`,
      prisma.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM support_help_articles WHERE status = 'PUBLISHED' AND slug IN ('create-po','rfq-bids','sales-quote','goods-receipt','exports','master-data','products-stock','goods-issue','reports','jump-menu','supplier-portal')`,
      prisma.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM support_routing_rules WHERE is_active`,
    ]);
    add('post: 4 support teams seeded', Number(teams[0]?.n ?? 0) === 4, `found ${teams[0]?.n ?? 0}`);
    add('post: 7 routing rules active', Number(rules[0]?.n ?? 0) === 7, `found ${rules[0]?.n ?? 0}`);
    add('post: help KB seeded (11 published articles)', Number(helpArticles[0]?.n ?? 0) === 11 && Number(helpPublished[0]?.n ?? 0) === 11, `published ${helpArticles[0]?.n ?? 0}, seeded slugs ${helpPublished[0]?.n ?? 0}`);
  }

  const failures = checks.filter((check) => !check.pass);
  console.log(`\n${process.argv[2] ?? 'history'}: ${checks.length - failures.length}/${checks.length} checks passed`);
  await prisma.$disconnect();
  if (failures.length > 0) process.exitCode = 1;
};

void main();
