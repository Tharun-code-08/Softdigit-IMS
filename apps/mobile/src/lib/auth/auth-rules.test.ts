import { describe, expect, it } from 'vitest';
import { accessStateFromError, moduleBlockedMessage } from './access-state';
import { buildClientHeaders, CLIENT_CAPABILITIES } from './client-headers';
import { needsSetup, setupCopy, startRoute } from './start-route';

describe('start route', () => {
  it('no session → sign in', () => {
    expect(startRoute(null, { onboardingStage: 'DONE' })).toBe('/(auth)/sign-in');
    expect(startRoute('t', null)).toBe('/(auth)/sign-in');
  });
  it('finished set-up (or an older server without a stage) → the app', () => {
    expect(startRoute('t', { onboardingStage: 'DONE' })).toBe('/(app)/(tabs)');
    expect(startRoute('t', {})).toBe('/(app)/(tabs)');
  });
  it('any pending stage → finish setting up', () => {
    expect(startRoute('t', { onboardingStage: 'PROFILE' })).toBe('/welcome/about');
    expect(startRoute('t', { onboardingStage: 'PLAN' })).toBe('/welcome/plan');
    // Two-step set-up is in the app (P12); anything else unknown still goes to "finish setting up".
    expect(startRoute('t', { onboardingStage: 'SECURITY' })).toBe('/security-setup');
    expect(startRoute('t', { onboardingStage: 'COMPANY' })).toBe('/finish-setup');
    for (const stage of ['SECURITY', 'COMPANY']) expect(needsSetup({ onboardingStage: stage })).toBe(true);
  });
  it('somebody who works only for HR → HR, once a pending stage is done', () => {
    expect(startRoute('t', { role: 'STAFF', isHr: true })).toBe('/(app)/hr');
    expect(startRoute('t', { role: 'STAFF', isHr: true, onboardingStage: 'SECURITY' })).toBe('/security-setup');
    // Beside another role HR is one of the apps.
    expect(startRoute('t', { role: 'ACCOUNTANT', isHr: true })).toBe('/(app)/(tabs)');
  });
  it('plain words per stage', () => {
    expect(setupCopy('SECURITY').title).toMatch(/two-step/);
    expect(setupCopy('PLAN').message).toMatch(/free trial/);
    expect(setupCopy('SETUP').title).toMatch(/website/);
  });
});

describe('access state from server errors', () => {
  it('reads the code from the error envelope or the top level', () => {
    expect(accessStateFromError(403, { error: { code: 'NO_WORKSPACE' } })?.kind).toBe('no-workspace');
    expect(accessStateFromError(403, { code: 'NO_WORKSPACE' })?.kind).toBe('no-workspace');
  });
  it('a suspended workspace signs the person out with a reason', () => {
    expect(accessStateFromError(403, { code: 'WORKSPACE_SUSPENDED' })).toEqual({ kind: 'suspended', message: 'This workspace has been suspended. Contact SoftDigit support.' });
    expect(accessStateFromError(401, { code: 'WORKSPACE_SUSPENDED' })).toBeNull();
  });
  it('carries the onboarding stage', () => {
    expect(accessStateFromError(403, { error: { code: 'ONBOARDING_INCOMPLETE', details: { stage: 'PLAN' } } })).toEqual({ kind: 'onboarding', stage: 'PLAN' });
    expect(accessStateFromError(403, { code: 'ONBOARDING_INCOMPLETE', details: { stage: 'SECURITY' } })).toEqual({ kind: 'onboarding', stage: 'SECURITY' });
  });
  it('read-only plan', () => {
    expect(accessStateFromError(403, { error: { code: 'SUBSCRIPTION_READ_ONLY' } })?.kind).toBe('read-only');
    expect(accessStateFromError(403, { error: { code: 'STAFF_NOT_ALLOWED' } })).toEqual({ kind: 'staff-only' });
  });
  it('ignores everything else', () => {
    expect(accessStateFromError(401, { error: { code: 'NO_WORKSPACE' } })).toBeNull();
    expect(accessStateFromError(403, { error: { code: 'MODULE_DISABLED' } })).toBeNull();
    expect(accessStateFromError(403, 'Forbidden')).toBeNull();
    expect(accessStateFromError(403, null)).toBeNull();
  });
});

describe('blocked module messages', () => {
  it('names the plan that includes it', () => {
    expect(moduleBlockedMessage({ usable: false, blockedBy: 'plan', requiredPlan: 'PLUS', label: 'Dispatch' })).toBe('Dispatch is part of the Plus plan. Plans are bought on our website.');
    expect(moduleBlockedMessage({ usable: false, blockedBy: 'plan', requiredPlan: 'PRO', label: 'Serial numbers' })).toContain('Pro plan');
  });
  it('uses the Starter and Growth names for a 2027 workspace, and the legacy names when the version is unknown', () => {
    const plus = { usable: false, blockedBy: 'plan', requiredPlan: 'PLUS', label: 'Dispatch' };
    const pro = { usable: false, blockedBy: 'plan', requiredPlan: 'PRO', label: 'Serial numbers' };
    expect(moduleBlockedMessage(plus, '2027')).toBe('Dispatch is part of the Growth plan. Plans are bought on our website.');
    expect(moduleBlockedMessage(pro, '2027')).toContain('Starter plan');
    expect(moduleBlockedMessage(plus, 'legacy')).toContain('Plus plan');
    expect(moduleBlockedMessage(plus, null)).toContain('Plus plan');
    expect(moduleBlockedMessage({ usable: false, blockedBy: 'plan', label: 'Reports' }, '2027')).toContain('a higher plan');
  });
  it('config, role and unknown reasons', () => {
    expect(moduleBlockedMessage({ usable: false, blockedBy: 'config', label: 'Pricing' })).toMatch(/switched off/);
    expect(moduleBlockedMessage({ usable: false, blockedBy: 'permission', label: 'Reports' })).toMatch(/Your role does not include Reports/);
    expect(moduleBlockedMessage(undefined)).toBe('This module is not available for your account.');
  });
});

describe('client headers', () => {
  it('always names the app and the device', () => {
    expect(buildClientHeaders({ deviceId: 'abc-123-def' })).toEqual({ 'X-Client': 'mobile-app', 'X-Device-Id': 'abc-123-def' });
  });
  it('encodes the device name and lists capabilities', () => {
    expect(buildClientHeaders({ deviceId: 'abc-123-def', deviceName: 'Tharun’s Pixel', capabilities: ['onboarding'] })).toEqual({
      'X-Client': 'mobile-app',
      'X-Device-Id': 'abc-123-def',
      'X-Device-Name': 'Tharun%E2%80%99s%20Pixel',
      'X-Client-Capabilities': 'onboarding',
    });
  });
  it('tells the server this build sends a reason for every stock count difference', () => {
    expect(CLIENT_CAPABILITIES).toContain('stocktake-reasons');
    expect(buildClientHeaders({ deviceId: 'abc-123-def', capabilities: CLIENT_CAPABILITIES })['X-Client-Capabilities']).toBe('onboarding,stocktake-reasons,hr,crm');
  });
  it('tells the server this build has the HR pages, so that it gets the notices of HR', () => {
    expect(CLIENT_CAPABILITIES).toContain('hr');
  });
  it('sends the build’s version and the kind of phone', () => {
    expect(buildClientHeaders({ deviceId: 'abc-123-def', appVersion: '1.0.0+4', platform: 'android' })).toEqual({
      'X-Client': 'mobile-app',
      'X-Device-Id': 'abc-123-def',
      'X-App-Version': '1.0.0+4',
      'X-App-Platform': 'android',
    });
    expect(buildClientHeaders({ deviceId: 'abc-123-def', appVersion: null })).not.toHaveProperty('X-App-Version');
  });
  it('drops an empty device name', () => {
    expect(buildClientHeaders({ deviceId: 'abc-123-def', deviceName: '  ' })).not.toHaveProperty('X-Device-Name');
  });
});
