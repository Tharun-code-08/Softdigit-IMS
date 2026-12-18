#!/usr/bin/env node
/**
 * Local guest-house account: a company running on the guest-house business
 * template (canteen menu at the till, parcel timings, blank-friendly import),
 * with an owner sign-in by email and password.
 *
 * Idempotent: every record is upserted by its unique key, so it can be run
 * again safely. Nothing existing is deleted.
 *
 *   node scripts/seed-guest-house.mjs
 *   GH_OWNER_PASSWORD='YourOwn' node scripts/seed-guest-house.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PrismaClient, RoleName, SubscriptionStatus } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import bcrypt from 'bcrypt';

const here = path.dirname(fileURLToPath(import.meta.url));
const apiRoot = path.resolve(here, '..');

if (process.env.NODE_ENV === 'production') {
  console.error('[guest-house] Refusing to seed with NODE_ENV=production.');
  process.exit(1);
}

// The API keeps its secrets in apps/api/.env; pull DATABASE_URL from there.
const envPath = path.join(apiRoot, '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (match && process.env[match[1]] === undefined) {
      process.env[match[1]] = match[2].replace(/^["']|["']$/g, '');
    }
  }
}

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error('[guest-house] DATABASE_URL is not set (apps/api/.env).');
  process.exit(1);
}
const dbHost = new URL(databaseUrl).hostname;
if (!['127.0.0.1', 'localhost', '::1'].includes(dbHost)) {
  console.error(`[guest-house] Refusing to seed ${dbHost}: not a local database. Set GH_SEED_ALLOW_REMOTE=1 to override.`);
  if (process.env.GH_SEED_ALLOW_REMOTE !== '1') process.exit(1);
}

const COMPANY_CODE = process.env.GH_COMPANY_CODE ?? 'GUESTHOUSE-CO';
const COMPANY_NAME = process.env.GH_COMPANY_NAME ?? 'Guest House';
const SHOP_NUMBER = process.env.GH_SHOP_NUMBER ?? 'GH-001';
const SHOP_NAME = process.env.GH_SHOP_NAME ?? 'Head Office';
const OWNER_EMAIL = (process.env.GH_OWNER_EMAIL ?? 'guesthouse@softdigit.local').toLowerCase();
const OWNER_NAME = process.env.GH_OWNER_NAME ?? 'Guest House Owner';
const OWNER_PASSWORD = process.env.GH_OWNER_PASSWORD ?? 'Guest@123';

const adapter = new PrismaPg({ connectionString: databaseUrl });
const prisma = new PrismaClient({ adapter });

// "Growth" is the 2027 name of the PLUS plan; it unlocks every plan feature.
const UNLOCK_END = new Date('2099-12-31T23:59:59.999Z');

async function main() {
  const company = await prisma.company.upsert({
    where: { companyCode: COMPANY_CODE },
    update: {
      isActive: true,
      subscriptionPlan: 'PLUS',
      subscriptionStatus: SubscriptionStatus.ACTIVE,
      subscriptionEndsAt: UNLOCK_END,
      trialEndsAt: UNLOCK_END,
    },
    create: {
      companyCode: COMPANY_CODE,
      companyName: COMPANY_NAME,
      address: '1 Guest Road',
      isActive: true,
      subscriptionPlan: 'PLUS',
      subscriptionStatus: SubscriptionStatus.ACTIVE,
      subscriptionEndsAt: UNLOCK_END,
      trialEndsAt: UNLOCK_END,
    },
  });
  console.log(`[guest-house] Company: ${company.companyCode} (${company.companyName}) — plan ${company.subscriptionPlan}`);

  // The guest-house business template: the web app reads this company setting.
  await prisma.companySetting.upsert({
    where: { companyId_key: { companyId: company.id, key: 'business.template' } },
    update: { value: 'guest-house' },
    create: { companyId: company.id, key: 'business.template', value: 'guest-house' },
  });
  console.log('[guest-house] Business template: guest-house');

  const shop = await prisma.shop.upsert({
    where: { shopNumber: SHOP_NUMBER },
    update: { companyId: company.id, isActive: true, shopName: SHOP_NAME },
    create: {
      shopNumber: SHOP_NUMBER,
      shopName: SHOP_NAME,
      address: '1 Guest Road',
      contactPerson: OWNER_NAME,
      mobile: '+0000000000',
      email: OWNER_EMAIL,
      companyId: company.id,
    },
  });
  console.log(`[guest-house] Plant: ${shop.shopNumber} — ${shop.shopName}`);

  const storage = await prisma.storageLocation.upsert({
    where: { shopId_code: { shopId: shop.id, code: 'MAIN' } },
    update: { isActive: true, name: 'Main store' },
    create: {
      shopId: shop.id,
      code: 'MAIN',
      name: 'Main store',
      description: 'Default guest house storage location',
      isActive: true,
    },
  });
  console.log(`[guest-house] Storage location: ${storage.code} — ${storage.name}`);

  const ownerRole = await prisma.role.findFirstOrThrow({ where: { name: RoleName.OWNER } });

  const passwordHash = await bcrypt.hash(OWNER_PASSWORD, 12);
  const user = await prisma.user.upsert({
    where: { email: OWNER_EMAIL },
    update: {
      name: OWNER_NAME,
      passwordHash,
      roleId: ownerRole.id,
      shopId: shop.id,
      isActive: true,
      failedLoginCount: 0,
      lockedUntil: null,
      onboardingStage: 'DONE',
      onboardingRequired: false,
    },
    create: {
      name: OWNER_NAME,
      email: OWNER_EMAIL,
      passwordHash,
      roleId: ownerRole.id,
      shopId: shop.id,
      isActive: true,
      onboardingStage: 'DONE',
    },
  });
  console.log(`[guest-house] Owner: ${user.email}`);

  await prisma.companyMembership.upsert({
    where: { userId_companyId: { userId: user.id, companyId: company.id } },
    update: { roleId: ownerRole.id, defaultShopId: shop.id, status: 'ACTIVE', removedAt: null },
    create: {
      userId: user.id,
      companyId: company.id,
      roleId: ownerRole.id,
      defaultShopId: shop.id,
      status: 'ACTIVE',
    },
  });
  console.log('[guest-house] Membership: OWNER @ Guest House');

  console.log('');
  console.log('  Sign-in   email: ' + OWNER_EMAIL);
  console.log('  Sign-in password: ' + OWNER_PASSWORD + '   (change with GH_OWNER_PASSWORD)');
  console.log('  Web UI            http://127.0.0.1:5200  →  log in with the credentials above');
}

try {
  await main();
} catch (err) {
  console.error(`[guest-house] ✗ ${err.message}`);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
