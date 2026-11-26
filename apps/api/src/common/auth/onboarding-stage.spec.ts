import { OnboardingStage, RoleName } from '@prisma/client';
import {
  mfaRequiredFor,
  mfaRequiredRoles,
  needsSecuritySetup,
  securityStageUpdate,
  securityStageUpdateFor,
  stageAfterSecurity,
  storedSignInMethod,
} from './onboarding-stage';

const DEFAULT = undefined;
const user = (role: RoleName, mfaEnabled: boolean, onboardingStage: OnboardingStage = OnboardingStage.DONE) => ({
  role: { name: role },
  mfaEnabled,
  onboardingStage,
  securityReturnStage: null,
});

describe('owner/admin/accountant MFA policy', () => {
  it('requires MFA for owners, admins and accountants by default', () => {
    expect([...mfaRequiredRoles(DEFAULT)].sort()).toEqual([RoleName.ACCOUNTANT, RoleName.ADMIN, RoleName.OWNER]);
    for (const role of Object.values(RoleName)) {
      expect(mfaRequiredFor(role, DEFAULT)).toBe(role === RoleName.OWNER || role === RoleName.ADMIN || role === RoleName.ACCOUNTANT);
    }
  });

  it('honours MFA_REQUIRED_ROLES, ignoring unknown names, and turns off when empty', () => {
    expect([...mfaRequiredRoles(' owner , SALES,notarole')].sort()).toEqual([RoleName.OWNER, RoleName.SALES]);
    expect(mfaRequiredRoles('').size).toBe(0);
    expect(needsSecuritySetup(user(RoleName.OWNER, false), '')).toBe(false);
  });

  it('keeps staff optional and leaves enrolled owners alone', () => {
    expect(securityStageUpdate(user(RoleName.WAREHOUSE_STAFF, false), DEFAULT)).toBeNull();
    expect(securityStageUpdate(user(RoleName.SALES, false), DEFAULT)).toBeNull();
    expect(securityStageUpdate(user(RoleName.OWNER, true), DEFAULT)).toBeNull();
    expect(securityStageUpdate(user(RoleName.ADMIN, true), DEFAULT)).toBeNull();
  });

  // The securityReturnStage table from the plan: nobody returns to the wrong place.
  it.each([
    ['existing owner without MFA', RoleName.OWNER, OnboardingStage.DONE, OnboardingStage.DONE],
    ['invited admin without MFA', RoleName.ADMIN, OnboardingStage.DONE, OnboardingStage.DONE],
    ['new owner after choosing a plan', RoleName.OWNER, OnboardingStage.SETUP, OnboardingStage.SETUP],
  ])('%s goes to SECURITY and comes back to %s', (_label, role, from, back) => {
    const update = securityStageUpdate(user(role, false, from), DEFAULT);
    expect(update).toEqual({ onboardingStage: OnboardingStage.SECURITY, securityReturnStage: from });
    expect(stageAfterSecurity({ ...update! })).toEqual({ onboardingStage: back, securityReturnStage: null });
  });

  it('does not overwrite the saved return stage when the user is already at SECURITY', () => {
    expect(securityStageUpdate({ ...user(RoleName.OWNER, false, OnboardingStage.SECURITY), securityReturnStage: OnboardingStage.DONE }, DEFAULT)).toBeNull();
  });

  it('returns to DONE when no return stage was saved, and ignores users not at SECURITY', () => {
    expect(stageAfterSecurity({ onboardingStage: OnboardingStage.SECURITY, securityReturnStage: null }))
      .toEqual({ onboardingStage: OnboardingStage.DONE, securityReturnStage: null });
    expect(stageAfterSecurity({ onboardingStage: OnboardingStage.DONE, securityReturnStage: null })).toBeNull();
    expect(stageAfterSecurity({ onboardingStage: OnboardingStage.PLAN, securityReturnStage: null })).toBeNull();
  });
});

describe('Google sessions and the authenticator rule', () => {
  it('password sessions keep the required-authenticator rule', () => {
    expect(securityStageUpdateFor(user(RoleName.OWNER, false), 'password', DEFAULT))
      .toEqual({ onboardingStage: OnboardingStage.SECURITY, securityReturnStage: OnboardingStage.DONE });
  });
  it('Google sessions never force enrollment', () => {
    expect(securityStageUpdateFor(user(RoleName.OWNER, false), 'google', DEFAULT)).toBeNull();
    expect(securityStageUpdateFor(user(RoleName.ACCOUNTANT, false, OnboardingStage.PROFILE), 'google', DEFAULT)).toBeNull();
  });
  it('a Google session returns a user parked at SECURITY without MFA to where they were', () => {
    expect(securityStageUpdateFor({ ...user(RoleName.OWNER, false, OnboardingStage.SECURITY), securityReturnStage: OnboardingStage.PLAN }, 'google', DEFAULT))
      .toEqual({ onboardingStage: OnboardingStage.PLAN, securityReturnStage: null });
  });
  it('leaves an enrolled user alone either way', () => {
    expect(securityStageUpdateFor(user(RoleName.OWNER, true), 'google', DEFAULT)).toBeNull();
    expect(securityStageUpdateFor(user(RoleName.OWNER, true), 'password', DEFAULT)).toBeNull();
  });
});

describe('mobile-number sessions follow the Google rule', () => {
  it('never force enrollment and return a parked user', () => {
    expect(securityStageUpdateFor(user(RoleName.OWNER, false), 'phone', DEFAULT)).toBeNull();
    expect(securityStageUpdateFor({ ...user(RoleName.ADMIN, false, OnboardingStage.SECURITY), securityReturnStage: OnboardingStage.DONE }, 'phone', DEFAULT))
      .toEqual({ onboardingStage: OnboardingStage.DONE, securityReturnStage: null });
  });
  it('a stored method is read back; anything unknown is a password sign-in', () => {
    expect(storedSignInMethod('phone')).toBe('phone');
    expect(storedSignInMethod('google')).toBe('google');
    expect(storedSignInMethod('password')).toBe('password');
    expect(storedSignInMethod('sms')).toBe('password');
    expect(storedSignInMethod(null)).toBe('password');
  });
});
