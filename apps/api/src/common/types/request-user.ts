import type { OnboardingStage, RoleName } from '@prisma/client';

export type RequestUser = {
  id: string;
  email: string;
  role: RoleName;
  shopId: string | null;
  companyId: string | null;
  /** Shops belonging to the user's company; empty for platform-wide admins. */
  tenantShopIds: string[];
  permissions: string[];
  /** Current onboarding stage (from the database on every request); DONE is normal access. */
  onboardingStage?: OnboardingStage;
  /** Present only while using an explicitly approved support diagnostic window. */
  supportSessionId?: string;
  supportOperatorId?: string;
};
