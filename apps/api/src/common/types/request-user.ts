import type { OnboardingStage, RoleName } from '@prisma/client';

export type RequestUser = {
  id: string;
  email: string;
  role: RoleName;
  shopId: string | null;
  companyId: string | null;
  /** Shops belonging to the user's company; empty for platform-wide admins. */
  tenantShopIds: string[];
  /**
   * The shops this person may act in (B6.1a): every shop of the company for company-wide roles;
   * for shop-scoped roles the home shop plus the shops granted in user_shop_access. Absent on users
   * built without it (job actors, tests): read it through accessibleShopIds() in shop-scope.ts,
   * which then keeps a shop-scoped role to its home shop.
   */
  accessibleShopIds?: string[];
  permissions: string[];
  /** Current onboarding stage (from the database on every request); DONE is normal access. */
  onboardingStage?: OnboardingStage;
  /** Present only while using an explicitly approved support diagnostic window. */
  supportSessionId?: string;
  supportOperatorId?: string;
};
