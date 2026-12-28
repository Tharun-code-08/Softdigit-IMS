import { randomUUID } from 'crypto';
import { INestApplication } from '@nestjs/common';
import { BillingCycle, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { deleteTestCompanies } from './helpers/delete-test-companies';

/**
 * Comments and files are private to a company. Meaningful only when the database role does not bypass RLS (CI runs it
 * that way).
 */
describe('Record comments (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let companyA: string;
  let companyB: string;
  const created: string[] = [];

  const asCompany = <T>(companyId: string, fn: () => Promise<T>) =>
    TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await fn());

  const createCompany = async () => {
    const tag = randomUUID().slice(0, 8).toUpperCase();
    const company = await prisma.company.create({
      data: {
        companyCode: `CMT-${tag}`,
        companyName: `Comments ${tag}`,
        subscriptionPlan: SubscriptionPlan.PLUS,
        subscriptionStatus: SubscriptionStatus.ACTIVE,
        billingCycle: BillingCycle.YEARLY,
      },
    });
    created.push(company.id);
    return company.id;
  };

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    companyA = await createCompany();
    companyB = await createCompany();
  });

  afterAll(async () => {
    if (!E2E_DB_ENABLED) return;
    try {
      await deleteTestCompanies(prisma, created);
    } finally {
      await app.close();
    }
  });

  it('keeps one company’s comments and files away from another', async () => {
    if (!E2E_DB_ENABLED) return;
    const recordId = randomUUID();
    const comment = await asCompany(companyA, () =>
      prisma.recordComment.create({
        data: {
          companyId: companyA,
          recordType: 'PRODUCT',
          recordId,
          authorId: randomUUID(),
          body: 'private to A',
          key: randomUUID(),
          attachments: { create: [{ companyId: companyA, key: randomUUID(), fileName: 'quote.pdf' }] },
        },
      }),
    );

    const seenFromB = await asCompany(companyB, async () => ({
      comments: await prisma.recordComment.findMany({ where: { recordId } }),
      files: await prisma.recordAttachment.findMany({ where: { commentId: comment.id } }),
    }));
    expect(seenFromB).toEqual({ comments: [], files: [] });
    expect(await asCompany(companyA, () => prisma.recordComment.count({ where: { recordId } }))).toBe(1);
  });

  it('refuses a row written for another company', async () => {
    if (!E2E_DB_ENABLED) return;
    await expect(
      asCompany(companyB, () =>
        prisma.recordComment.create({
          data: { companyId: companyA, recordType: 'PRODUCT', recordId: randomUUID(), authorId: randomUUID(), key: randomUUID() },
        }),
      ),
    ).rejects.toThrow(/row-level security/);
  });
});
