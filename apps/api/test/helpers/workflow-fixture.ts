import type { INestApplication } from '@nestjs/common';
import { BillingCycle, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { PRICES_INCLUDE_TAX_KEY } from '../../src/common/gst/prices-include-tax';
import { DOCUMENT_SERIES_MODULES } from '../../src/modules/document-series/document-series.constants';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../../src/prisma/prisma.service';
import { authed, login, uniqueCode, unwrap, type AuthSession } from './e2e-http';

export type WorkflowContext = {
  token: string;
  user: AuthSession['user'];
  companyId: string;
  shopId: string;
  productId: string;
  supplierId: string;
  customerId: string;
  storageLocationId: string;
};

/** Password of every fixture owner, for tests that must log in again (e.g. long load runs). */
export const WORKFLOW_OWNER_PASSWORD = 'E2eOwner@123';

/**
 * Creates an isolated master-data slice for one workflow test run:
 * company → plant (shop) → owner user → product → supplier → customer.
 *
 * The tenant workspace (company/shop/owner) is created directly through
 * Prisma, mirroring SignupService.createWorkspaceFromPending — companies
 * are only created during sign-up, so POST /companies intentionally
 * rejects. Business master data is then created through the real API.
 */
export async function seedWorkflowMasterData(app: INestApplication, options: { pricesIncludeTax?: boolean } = {}): Promise<WorkflowContext> {
  const prisma = app.get(PrismaService);
  const suffix = uniqueCode('E2E');

  const ownerRole = await prisma.role.findFirst({ where: { name: RoleName.OWNER } });
  if (!ownerRole) {
    throw new Error('OWNER role missing — run migrations/seed before e2e tests.');
  }

  const ownerEmail = `owner-${suffix.toLowerCase()}@e2e.local`;
  const passwordHash = await bcrypt.hash(WORKFLOW_OWNER_PASSWORD, 4);

  const { company, shop } = await prisma.$transaction(async (tx) => {
    // PLUS plan: workflow suites exercise gated features (RFQ, PO, sales,
    // invoices), all of which are blocked on TRIAL by planAllowsFeature().
    const company = await tx.company.create({
      data: {
        companyCode: `CO-${suffix}`,
        companyName: `E2E Company ${suffix}`,
        address: '1 Test Lane',
        isActive: true,
        subscriptionPlan: SubscriptionPlan.PLUS,
        subscriptionStatus: SubscriptionStatus.ACTIVE,
        billingCycle: BillingCycle.YEARLY,
        subscriptionEndsAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
      },
    });
    const shop = await tx.shop.create({
      data: {
        shopNumber: `PL-${suffix}`.slice(0, 20),
        shopName: `E2E Plant ${suffix}`,
        address: '2 Warehouse Road',
        contactPerson: 'Ops Lead',
        mobile: '+94771234567',
        email: `plant-${suffix.toLowerCase()}@e2e.local`,
        companyId: company.id,
        isActive: true,
      },
    });
    await tx.user.create({
      data: {
        name: `E2E Owner ${suffix}`,
        email: ownerEmail,
        passwordHash,
        roleId: ownerRole.id,
        shopId: shop.id,
        isActive: true,
      },
    });
    // Configure all document series as shop-scoped so each test company
    // generates unique numbers.  Without this, all companies share the same
    // global prefix (PO-00001, RFQ-00001, …) which causes P2002 collisions
    // across tests that each seed their own company.
    await Promise.all(
      DOCUMENT_SERIES_MODULES.map((m) =>
        tx.documentSeriesConfig.create({
          data: {
            companyId: company.id,
            shopId: null,
            docType: m.docType,
            moduleLabel: m.moduleLabel,
            prefix: m.defaultPrefix,
            startingNumber: m.defaultStartingNumber,
            padWidth: m.defaultPadWidth,
            restartPeriod: m.defaultRestartPeriod,
            shopScoped: true,
            enabled: true,
            useCategoryPrefix: m.defaultUseCategoryPrefix ?? false,
          },
        }),
      ),
    );
    // The company is made directly, like one that existed before GST-inclusive (MRP) pricing:
    // those keep prices before GST (migration 20270203000000), so the suites' tax maths holds.
    // A suite about MRP pricing passes { pricesIncludeTax: true }.
    await tx.companySetting.create({
      data: { companyId: company.id, key: PRICES_INCLUDE_TAX_KEY, value: String(options.pricesIncludeTax ?? false) },
    });
    return { company, shop };
  });

  const { accessToken: token, user } = await login(app, ownerEmail, WORKFLOW_OWNER_PASSWORD);
  const api = authed(app, token);

  const productRes = await api.post('/api/v1/products').send({
    productCode: `SKU-${suffix}`.slice(0, 40),
    description: `E2E Widget ${suffix}`,
    uom: 'PCS',
    category: 'e2e',
    purchasePrice: 10,
    sellingPrice: 19.99,
    // Saved at 0% like a product made before GST suggestions (#643): edits keep it, and the
    // suites' totals stay before tax. A suite that needs GST on the line sets its own rate.
    gstRate: 0,
    plants: [{ shopId: shop.id, openingStock: 0, minStockLevel: 5 }],
  });
  expect(productRes.status).toBe(201);
  const product = unwrap<{ id: string }>(productRes.body);

  const supplierRes = await api.post('/api/v1/suppliers').send({
    supplierCode: `SUP-${suffix}`.slice(0, 30),
    supplierName: `E2E Supplier ${suffix}`,
    email: `supplier-${suffix.toLowerCase()}@e2e.local`,
    phone: '+94771234568',
  });
  expect(supplierRes.status).toBe(201);
  const supplier = unwrap<{ id: string }>(supplierRes.body);

  const customerRes = await api.post('/api/v1/customers').send({
    customerCode: `CUS-${suffix}`.slice(0, 30),
    customerName: `E2E Customer ${suffix}`,
    email: `customer-${suffix.toLowerCase()}@e2e.local`,
    phone: '+94771234569',
    shopId: shop.id,
  });
  expect(customerRes.status).toBe(201);
  const customer = unwrap<{ id: string }>(customerRes.body);

  const locationRes = await api.post('/api/v1/storage-locations').send({
    shopId: shop.id,
    code: 'MAIN',
    name: 'Main Store',
  });
  expect(locationRes.status).toBe(201);
  const location = unwrap<{ id: string }>(locationRes.body);

  return {
    token,
    user,
    companyId: company.id,
    shopId: shop.id,
    productId: product.id,
    supplierId: supplier.id,
    customerId: customer.id,
    storageLocationId: location.id,
  };
}
