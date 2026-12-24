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
  /** B6.1b: the membership's home shop, set when X-Shop-Id picked another working shop (then shopId). */
  homeShopId?: string | null;
  /**
   * B6.1a-2: for a shop-scoped person, the granted shops where a role-in-shop narrows them, with
   * what they may do there (company role ∩ role-in-shop). A shop not listed uses the company role.
   */
  shopPermissions?: Record<string, string[]>;
  /**
   * What the current route asks for, set by PermissionsGuard. A narrowed shop that doesn't satisfy it
   * drops out of accessibleShopIds() for this request, so shop checks and list filters enforce it.
   */
  routePermissions?: { all: readonly string[]; any: readonly string[] };
  permissions: string[];
  /** The person works for HR in this company, beside the role. */
  isHr?: boolean;
  /** The Owner said yes to this person seeing salaries, beside the role. */
  seesPay?: boolean;
  /** The staff record that is this person's own, when their other login is linked to it. */
  ownEmployeeId?: string;
  /** On a staff login whose person has a last day: from when on it only sends what waits on the phone, and until when. */
  workEndedAt?: Date;
  sendsUntil?: Date;
  /** The sign-in this request belongs to. Absent on access tokens from before it was added, API keys and jobs. */
  sessionId?: string;
  /** Set on HR pages by HrDoorGuard: the person has to type a code before a step that asks for a fresh one. */
  hrCodeNeeded?: boolean;
  /**
   * Mobile roadmap A10: set when the access token belongs to a phone-app session (its device id).
   * Routes marked @RequireStepUp() then need a fresh step-up pass from that phone.
   */
  appDeviceId?: string;
  /** Current onboarding stage (from the database on every request); DONE is normal access. */
  onboardingStage?: OnboardingStage;
  /** Present only while using an explicitly approved support diagnostic window. */
  supportSessionId?: string;
  supportOperatorId?: string;
  /**
   * B6.2a: the request authenticated with this API key, acting as its creator (id, role and shops) with only the
   * key's permissions. Such a request may only call routes that require a permission.
   */
  apiKeyId?: string;
};
