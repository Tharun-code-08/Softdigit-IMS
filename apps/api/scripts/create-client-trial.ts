/**
 * Creates a client's account for them: an owner, their workspace on the free trial, and every plan feature the
 * trial lacks unlocked until the trial ends (the Control Center's feature grants). Used when we sign a client up
 * ourselves instead of them going through Google or phone sign-up.
 *
 *   npm run client:create-trial -w apps/api -- --email client@example.com --name "Client Name" --dry-run
 *   npm run client:create-trial -w apps/api -- --email client@example.com --name "Client Name"
 *
 * The account gets no usable password, like a phone sign-up: the client sets their own with "Forgot password"
 * (send the link with POST /api/v1/auth/password-reset/request, method magic_link, after this has run).
 * No terms consent is recorded for them. Upgrading later is the normal Billing page; grants that outlive a
 * paid plan change nothing, and they end on the trial's last day anyway.
 *
 * --dry-run does all of it inside a transaction that is rolled back, against the real database.
 * Refuses an email that already has an account. Uses DATABASE_URL (the app role) with system access, as the app does.
 */
import { randomBytes } from 'crypto';
import * as bcrypt from 'bcrypt';
import { config as loadEnv } from 'dotenv';
import { join } from 'path';
import { OnboardingStage, PrismaClient, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { uniqueCompanyCode } from '../src/common/company/company-code';
import { PLAN_FEATURE_KEYS } from '../src/common/plans/feature-grants';
import { planAllowsFeature, trialEndDate } from '../src/common/plans/plan-config';
import { createDefaultLocation } from '../src/modules/shops/default-location';
import { createPgAdapter } from '../src/prisma/pg-adapter';

const ROLLBACK = Symbol('dry-run rollback');

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  loadEnv({ path: join(__dirname, '..', '.env'), quiet: true });
  const email = arg('email')?.trim().toLowerCase();
  const name = arg('name')?.trim();
  const dryRun = process.argv.includes('--dry-run');
  const grantedBy = arg('granted-by')?.trim() || 'create-client-trial script';
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Give --email with a valid address.');
  if (!name) throw new Error('Give --name, the client’s name.');

  const prisma = new PrismaClient({ adapter: createPgAdapter() });
  const now = new Date();
  // The 2027 trial (15 days), the length every new sign-up gets now.
  const trialEndsAt = trialEndDate(now, true);
  // No usable password: the client sets one with "Forgot password", as after a phone sign-up.
  const passwordHash = await bcrypt.hash(randomBytes(32).toString('base64url'), 12);

  let summary: Record<string, unknown> = {};
  try {
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.current_company_id', '', true), set_config('app.allow_unscoped_access', 'true', true)`;
      if (await tx.user.findUnique({ where: { email }, select: { id: true } })) throw new Error(`${email} already has an account. Nothing was changed.`);
      const role = await tx.role.findFirst({ where: { name: RoleName.OWNER } });
      if (!role) throw new Error('System roles are not initialized.');

      const user = await tx.user.create({ data: { name, email, passwordHash, roleId: role.id, onboardingStage: OnboardingStage.DONE, onboardingRequired: false } });

      // As the trial sign-up makes it (WelcomeService.ensureWorkspace): "<first name>'s Workspace", renamable in Settings.
      const first = name.split(/\s+/)[0] ?? '';
      const company = await tx.company.create({ data: {
        companyCode: await uniqueCompanyCode(tx, first), companyName: `${first || 'My'}'s Workspace`.slice(0, 100), isActive: true,
        subscriptionPlan: SubscriptionPlan.TRIAL, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: null,
        trialStartsAt: now, trialEndsAt, subscriptionEndsAt: null,
      } });
      const readable = `HQ-${company.companyCode}`;
      const taken = await tx.shop.findUnique({ where: { shopNumber: readable }, select: { id: true } });
      const shopNumber = taken ? `${readable}-${randomBytes(2).toString('hex').toUpperCase()}` : readable;
      const shop = await tx.shop.create({ data: { companyId: company.id, shopNumber, shopName: 'Head Office', address: '', contactPerson: name, mobile: '', email } });
      await createDefaultLocation(tx, shop.id, user.id);
      await tx.companyMembership.create({ data: { userId: user.id, companyId: company.id, roleId: role.id, defaultShopId: shop.id, lastUsedAt: now } });
      // No trial_claims row: it needs a phone or Google proof (check trial_claims_has_proof). The workspace's own
      // trialStartsAt already refuses a second trial (WelcomeService.snapshot / ensureWorkspace).

      // Every feature the trial plan does not include, until the trial ends (FeatureGrantService.grant, without the admin request).
      const features = PLAN_FEATURE_KEYS.filter((f) => !planAllowsFeature(SubscriptionPlan.TRIAL, f));
      for (const feature of features) {
        await tx.companyFeatureGrant.create({ data: { companyId: company.id, feature, reason: 'Client trial with every feature, set up by Softdigit', endsAt: trialEndsAt, grantedByEmail: grantedBy } });
      }

      summary = {
        dryRun, email, userId: user.id, companyId: company.id, companyCode: company.companyCode, companyName: company.companyName,
        shopNumber, plan: company.subscriptionPlan, trialStartsAt: now.toISOString(), trialEndsAt: trialEndsAt.toISOString(),
        trialDays: Math.round((trialEndsAt.getTime() - now.getTime()) / 86_400_000),
        featuresInTrial: PLAN_FEATURE_KEYS.length - features.length, featuresGranted: features,
      };
      if (dryRun) throw ROLLBACK;
    }, { timeout: 30_000 });
  } catch (error) {
    if (error !== ROLLBACK) throw error;
  } finally {
    await prisma.$disconnect();
  }
  console.log(JSON.stringify(summary, null, 2));
  console.log(dryRun ? 'Dry run: everything above was rolled back.' : 'Created. Now send the password link (POST /auth/password-reset/request, method magic_link).');
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
