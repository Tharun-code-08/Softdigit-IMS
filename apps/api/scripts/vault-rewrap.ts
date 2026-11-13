/**
 * Vault master-key rotation (#195): re-seal every tenant secret under the active
 * key, so an old key can be removed from SECRET_VAULT_KEYS.
 *
 *   DATABASE_URL=... npm run vault:rewrap -w apps/api              # re-wrap, then report
 *   DATABASE_URL=... npm run vault:rewrap -w apps/api -- --check   # report only
 *
 * Run it with the same SECRET_VAULT_KEYS and SECRET_VAULT_ACTIVE_KEY as the API.
 * It prints how many secrets each key holds, never a value. Exit code 1 means some
 * secret is still under a key other than the active one (with --check), or could
 * not be re-wrapped: keep the old key until it is 0. The steps are in docs/DEPLOYMENT.md.
 */
import 'reflect-metadata';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { config as loadEnv } from 'dotenv';
import { join } from 'path';
import { keyringFromEnv } from '../src/modules/secret-vault/vault-crypto';
import { rewrapStaleSecrets, secretsByKey } from '../src/modules/secret-vault/vault-rotation';

async function main() {
  // Like prisma.config.ts: apps/api/.env, with variables already set taking precedence.
  loadEnv({ path: join(__dirname, '..', '.env'), quiet: true });
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set');
  const keyring = keyringFromEnv();
  // Covers every tenant, so the session opts out of tenant RLS, as the seed does.
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL, options: '-c app.allow_unscoped_access=true' }),
  });
  try {
    const check = process.argv.includes('--check');
    console.log(`Vault keys configured: ${[...keyring.keys.keys()].join(', ')}; active: ${keyring.activeId}`);
    let failed = 0;
    if (!check) {
      const result = await rewrapStaleSecrets(prisma, keyring);
      console.log(`Re-wrapped ${result.rewrapped} secret(s) under ${keyring.activeId}; ${result.changedMeanwhile} rotated by their tenant meanwhile.`);
      for (const f of result.failed) console.log(`  Could not re-wrap ${f.name} of company ${f.companyId} (key ${f.kekId}): ${f.reason}`);
      failed = result.failed.length;
    }
    const byKey = await secretsByKey(prisma);
    console.log(`Secrets by key: ${Object.entries(byKey).map(([k, n]) => `${k}=${n}`).join(', ') || 'none'}`);
    const stale = Object.entries(byKey).filter(([k]) => k !== keyring.activeId).reduce((sum, [, n]) => sum + n, 0);
    if (stale || failed) {
      console.log(`\n${stale} secret(s) are not under ${keyring.activeId}. Keep every key that still holds secrets in SECRET_VAULT_KEYS.`);
      process.exitCode = 1;
    } else {
      console.log(`\nEvery secret is under ${keyring.activeId}. Keys other than it can be removed from SECRET_VAULT_KEYS.`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 2;
});
