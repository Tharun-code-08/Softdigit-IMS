import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { GoogleOnboardingService } from './google-onboarding.service';
import { hashOAuthValue } from './google-identity.service';
import { flowErrorCode } from './google-flow-errors';

// Real bcrypt (12 rounds) makes the account-creating cases slow under a loaded full run.
jest.mock('bcrypt', () => ({ hash: jest.fn().mockResolvedValue('hash') }));

const identity = { subject: 'subject', email: 'owner@example.com', name: 'Asha Rao', picture: null };

describe('Google-first sign-in and sign-up', () => {
  const base = () => ({ id: 'i1', status: 'OAUTH_PENDING', purpose: 'SIGNUP', loginOnly: false, inviteId: null, sessionHash: hashOAuthValue('browser'), stateHash: hashOAuthValue('state'), nonceHash: hashOAuthValue('nonce'), pkceVerifier: 'verifier', expiresAt: new Date(Date.now() + 3600000), oauthExpiresAt: new Date(Date.now() + 600000), plan: 'PRO', billingCycle: 'MONTHLY', amountPaise: 0, userId: null, companyId: null, orderId: null, googleSubject: null, verifiedEmail: null, profileName: null, profilePicture: null, linkAttempts: 0 });
  function setup(overrides: Record<string, unknown> = {}, config: Record<string, unknown> = {}) {
    const intent = { ...base(), ...overrides };
    const prisma = {
      signupIntent: { findUnique: jest.fn().mockResolvedValue(intent), update: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 1 }), create: jest.fn().mockImplementation(({ data }) => ({ ...base(), id: 'tap', ...data })) },
      oAuthAccount: { findUnique: jest.fn().mockResolvedValue(null), create: jest.fn() },
      user: { findUnique: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({ id: 'new-user' }) },
      role: { findFirst: jest.fn().mockResolvedValue({ id: 'owner-role' }) },
      $transaction: jest.fn(),
    };
    prisma.$transaction.mockImplementation((work: (tx: unknown) => unknown) => work(prisma));
    const google = { settings: jest.fn(), authorizationUrl: jest.fn().mockReturnValue('https://accounts.google.com/o/oauth2/v2/auth'), exchange: jest.fn().mockResolvedValue(identity), verifyCredential: jest.fn().mockResolvedValue(identity) };
    const auth = { validateCredentials: jest.fn(), issueSessionForUser: jest.fn().mockResolvedValue({ accessToken: 'a', refreshCookieValue: 'r', user: {} }) };
    const mfa = { createLoginChallenge: jest.fn().mockResolvedValue({ mfaRequired: true, challengeToken: 'c' }) };
    const invites = { validInviteForGoogle: jest.fn().mockResolvedValue({ id: 'inv1', email: 'owner@example.com' }), acceptWithGoogle: jest.fn().mockResolvedValue('invited-user') };
    const service = new GoogleOnboardingService(prisma as any, new ConfigService(config), google as any, auth as any, mfa as any, invites as any);
    return { service, prisma, google, auth, intent, mfa, invites };
  }
  const createdUser = (prisma: ReturnType<typeof setup>['prisma']) => prisma.user.create.mock.calls[0]?.[0]?.data;

  describe('start', () => {
    it('stores the pricing preselection without charging anything', async () => {
      const { service, prisma } = setup();
      const result = await service.start({ plan: 'plus', billing: 'yearly' });
      expect(prisma.signupIntent.create).toHaveBeenCalledWith({ data: expect.objectContaining({ purpose: 'SIGNUP', plan: 'PLUS', billingCycle: 'YEARLY', amountPaise: 0, sessionHash: hashOAuthValue(result.session) }) });
    });
    it('treats loginOnly as a LOGIN round trip', async () => {
      const { service, prisma } = setup();
      await service.start({ loginOnly: true });
      expect(prisma.signupIntent.create).toHaveBeenCalledWith({ data: expect.objectContaining({ purpose: 'LOGIN', loginOnly: true }) });
    });
    it('keeps only known attribution fields', async () => {
      const { service, prisma } = setup();
      await service.start({ attribution: { utm_source: 'google', evil: 'x'.repeat(5000) } as any });
      expect(prisma.signupIntent.create.mock.calls[0][0].data.attribution).toEqual({ utm_source: 'google' });
    });
    it('refuses new sign-ups when SIGNUP_ENABLED is off, but still allows sign-in', async () => {
      const { service, prisma } = setup({}, { SIGNUP_ENABLED: 'false' });
      await expect(service.start({})).rejects.toThrow('disabled');
      await expect(service.start({ purpose: 'login' })).resolves.toBeDefined();
      expect(prisma.signupIntent.create).toHaveBeenCalledTimes(1);
    });
    it('is off too when the setting arrives as a boolean, as the validated configuration gives it', async () => {
      const { service } = setup({}, { SIGNUP_ENABLED: false });
      await expect(service.start({})).rejects.toThrow('disabled');
    });
    it('validates the invitation before an INVITE round trip', async () => {
      const { service, prisma, invites } = setup();
      await expect(service.start({ purpose: 'invite' })).rejects.toThrow('Invitation link');
      await service.start({ purpose: 'invite', inviteToken: 't'.repeat(32) });
      expect(invites.validInviteForGoogle).toHaveBeenCalled();
      expect(prisma.signupIntent.create).toHaveBeenCalledWith({ data: expect.objectContaining({ purpose: 'INVITE', inviteId: 'inv1' }) });
    });
    it('fails safely before storing intents when Google is unconfigured', async () => {
      const { service, google, prisma } = setup(); google.settings.mockImplementation(() => { throw new Error('Not configured'); });
      await expect(service.start({})).rejects.toThrow(); expect(prisma.signupIntent.create).not.toHaveBeenCalled();
    });
  });

  describe('redirect callback', () => {
    it('rejects expired browser intents', async () => {
      const { service, prisma } = setup({ expiresAt: new Date(0) });
      await expect(service.callback('browser', 'state', 'code')).rejects.toThrow('expired');
      expect(prisma.signupIntent.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'EXPIRED' }) }));
    });
    it('rejects a wrong state without exchanging the code', async () => {
      const { service, google } = setup();
      await expect(service.callback('browser', 'other', 'code')).rejects.toThrow('Invalid or expired');
      expect(google.exchange).not.toHaveBeenCalled();
    });
    it('processes a code/state pair only once', async () => {
      const { service, prisma, google } = setup(); prisma.signupIntent.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.callback('browser', 'state', 'code')).rejects.toThrow('already processed');
      expect(google.exchange).not.toHaveBeenCalled();
    });
  });

  describe('identity resolver (purpose matrix)', () => {
    it('SIGNUP: a new identity becomes an owner at stage PROFILE with no workspace', async () => {
      const { service, prisma } = setup();
      await expect(service.callback('browser', 'state', 'code')).resolves.toBe('finish');
      expect(createdUser(prisma)).toEqual(expect.objectContaining({ email: 'owner@example.com', roleId: 'owner-role', onboardingStage: 'PROFILE' }));
      expect(createdUser(prisma)).not.toHaveProperty('shopId');
      expect(prisma.oAuthAccount.create).toHaveBeenCalledWith({ data: expect.objectContaining({ providerSubject: 'subject', userId: 'new-user' }) });
    });
    it('LOGIN: an unknown identity creates no account and offers sign-up', async () => {
      const { service, prisma } = setup({ purpose: 'LOGIN', loginOnly: true });
      await expect(service.callback('browser', 'state', 'code')).resolves.toBe('signup-offer');
      expect(prisma.user.create).not.toHaveBeenCalled();
      expect(prisma.oAuthAccount.create).not.toHaveBeenCalled();
    });
    it.each(['SIGNUP', 'LOGIN'])('%s: a linked identity signs in without creating anything', async (purpose) => {
      const { service, prisma } = setup({ purpose });
      prisma.oAuthAccount.findUnique.mockResolvedValue({ userId: 'u1', user: { id: 'u1', isActive: true, deletedAt: null, lockedUntil: null } });
      await expect(service.callback('browser', 'state', 'code')).resolves.toBe('finish');
      expect(prisma.user.create).not.toHaveBeenCalled();
      expect(prisma.signupIntent.update).toHaveBeenCalledWith({ where: { id: 'i1' }, data: { userId: 'u1', status: 'ACCOUNT_CREATED' } });
    });
    it.each(['SIGNUP', 'LOGIN', 'INVITE'])('%s: a matching email never links without the password', async (purpose) => {
      const { service, prisma, invites } = setup({ purpose, inviteId: 'inv1' }); prisma.user.findUnique.mockResolvedValue({ id: 'existing' });
      await expect(service.callback('browser', 'state', 'code')).resolves.toBe('link');
      expect(prisma.oAuthAccount.create).not.toHaveBeenCalled(); expect(prisma.user.create).not.toHaveBeenCalled();
      expect(invites.acceptWithGoogle).not.toHaveBeenCalled();
    });
    it('a locked linked account is refused with a reason the page can show', async () => {
      const { service, prisma } = setup();
      prisma.oAuthAccount.findUnique.mockResolvedValue({ userId: 'u1', user: { isActive: true, deletedAt: null, lockedUntil: new Date(Date.now() + 60000) } });
      const error = await service.callback('browser', 'state', 'code').catch(e => e);
      expect(flowErrorCode(error)).toBe('account-unavailable');
      expect(prisma.signupIntent.update).toHaveBeenCalledWith(expect.objectContaining({ data: { status: 'FAILED' } }));
    });
    it('SIGNUP with sign-ups disabled is refused at the callback too', async () => {
      const { service } = setup({}, { SIGNUP_ENABLED: 'false' });
      expect(flowErrorCode(await service.callback('browser', 'state', 'code').catch(e => e))).toBe('signup-disabled');
    });
    it('INVITE: a new identity joins the invited workspace through the invite service', async () => {
      const { service, prisma, invites } = setup({ purpose: 'INVITE', inviteId: 'inv1' });
      await expect(service.callback('browser', 'state', 'code')).resolves.toBe('finish');
      expect(invites.acceptWithGoogle).toHaveBeenCalledWith('inv1', identity, null);
      expect(prisma.user.create).not.toHaveBeenCalled();
      expect(prisma.signupIntent.update).toHaveBeenCalledWith({ where: { id: 'i1' }, data: { userId: 'invited-user', status: 'ACCOUNT_CREATED' } });
    });
    it('INVITE: an existing linked account accepts as itself', async () => {
      const { service, prisma, invites } = setup({ purpose: 'INVITE', inviteId: 'inv1' });
      prisma.oAuthAccount.findUnique.mockResolvedValue({ userId: 'u1', user: { id: 'u1', isActive: true, deletedAt: null, lockedUntil: null } });
      await service.callback('browser', 'state', 'code');
      expect(invites.acceptWithGoogle).toHaveBeenCalledWith('inv1', identity, 'u1');
    });
    it('LINK: refuses a Google account that belongs to another user', async () => {
      const { service, prisma } = setup({ purpose: 'LINK', userId: 'me' });
      prisma.oAuthAccount.findUnique.mockResolvedValue({ userId: 'someone-else', user: {} });
      expect(flowErrorCode(await service.callback('browser', 'state', 'code').catch(e => e))).toBe('subject-taken');
      expect(prisma.oAuthAccount.create).not.toHaveBeenCalled();
    });
    it('LINK: attaches an unused Google account to the signed-in user', async () => {
      const { service, prisma } = setup({ purpose: 'LINK', userId: 'me' });
      await expect(service.callback('browser', 'state', 'code')).resolves.toBe('linked');
      expect(prisma.oAuthAccount.create).toHaveBeenCalledWith({ data: expect.objectContaining({ providerSubject: 'subject', userId: 'me' }) });
    });
  });

  describe('One Tap', () => {
    it('verifies the credential against the nonce cookie and resolves like the callback', async () => {
      const { service, google, prisma } = setup();
      const result = await service.oneTap('nonce-value', { credential: 'x'.repeat(40) });
      expect(google.verifyCredential).toHaveBeenCalledWith('x'.repeat(40), hashOAuthValue('nonce-value'));
      expect(prisma.signupIntent.create).toHaveBeenCalledWith({ data: expect.objectContaining({ stateHash: hashOAuthValue('one-tap:nonce-value'), status: 'GOOGLE_AUTHENTICATED' }) });
      expect(result.next).toBe('finish');
    });
    it('refuses a replayed credential (its nonce was already used)', async () => {
      const { service, prisma } = setup();
      prisma.signupIntent.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' }));
      await expect(service.oneTap('nonce-value', { credential: 'x'.repeat(40) })).rejects.toThrow('already used');
      expect(prisma.user.create).not.toHaveBeenCalled();
    });
    it('refuses without the nonce cookie and never verifies', async () => {
      const { service, google } = setup();
      await expect(service.oneTap(undefined, { credential: 'x'.repeat(40) })).rejects.toThrow('ended');
      expect(google.verifyCredential).not.toHaveBeenCalled();
    });
    it('LOGIN with an unknown identity offers sign-up instead of creating an account', async () => {
      const { service, prisma } = setup();
      await expect(service.oneTap('n', { credential: 'x'.repeat(40), purpose: 'login' })).resolves.toMatchObject({ next: 'signup-offer' });
      expect(prisma.user.create).not.toHaveBeenCalled();
    });
  });

  describe('landing page handoff claim', () => {
    const fresh = { purpose: 'LOGIN', status: 'GOOGLE_AUTHENTICATED', createdAt: new Date() };
    it('swaps the session for a fresh one, once', async () => {
      const { service, prisma } = setup(fresh);
      const session = await service.claimHandoff('browser');
      expect(session).toEqual(expect.any(String));
      expect(session).not.toBe('browser');
      expect(prisma.signupIntent.updateMany).toHaveBeenCalledWith({ where: { id: 'i1', sessionHash: hashOAuthValue('browser') }, data: { sessionHash: hashOAuthValue(session) } });
    });
    it('refuses a second claim', async () => {
      const { service, prisma } = setup(fresh); prisma.signupIntent.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.claimHandoff('browser')).rejects.toThrow('already used');
    });
    it('refuses after 2 minutes, for other purposes, without the cookie and for an ended sign-in', async () => {
      await expect(setup({ ...fresh, createdAt: new Date(Date.now() - 121_000) }).service.claimHandoff('browser')).rejects.toThrow('expired');
      await expect(setup({ ...fresh, purpose: 'SIGNUP' }).service.claimHandoff('browser')).rejects.toThrow('expired');
      await expect(setup(fresh).service.claimHandoff(undefined)).rejects.toThrow('ended');
      await expect(setup({ ...fresh, status: 'FAILED' }).service.claimHandoff('browser')).rejects.toThrow('Start again');
    });
  });

  describe('confirm sign-up after a LOGIN offer', () => {
    const offered = { status: 'GOOGLE_AUTHENTICATED', purpose: 'LOGIN', googleSubject: 'subject', verifiedEmail: 'owner@example.com', profileName: 'Asha Rao' };
    it('creates the owner once', async () => {
      const { service, prisma } = setup(offered);
      await service.confirmSignup('browser');
      expect(createdUser(prisma)).toEqual(expect.objectContaining({ onboardingStage: 'PROFILE' }));
    });
    it('a second click cannot create a second user', async () => {
      const { service, prisma } = setup(offered); prisma.signupIntent.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.confirmSignup('browser')).rejects.toThrow('already processed');
      expect(prisma.user.create).not.toHaveBeenCalled();
    });
    it('is only for LOGIN offers', async () => {
      const { service } = setup({ ...offered, purpose: 'SIGNUP' });
      await expect(service.confirmSignup('browser')).rejects.toThrow('not available');
    });
  });

  describe('link with the existing password', () => {
    const pending = { status: 'GOOGLE_AUTHENTICATED', googleSubject: 'subject', verifiedEmail: 'owner@example.com' };
    it('stops after five attempts', async () => {
      const { service, prisma, auth } = setup(pending); prisma.signupIntent.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.link('browser', 'password', {})).rejects.toThrow('Too many');
      expect(auth.validateCredentials).not.toHaveBeenCalled();
    });
    it('links, then accepts the invitation for an INVITE round trip', async () => {
      const { service, prisma, auth, invites } = setup({ ...pending, purpose: 'INVITE', inviteId: 'inv1' }); auth.validateCredentials.mockResolvedValue({ id: 'u1', email: 'owner@example.com' });
      await service.link('browser', 'password', {});
      expect(prisma.oAuthAccount.create).toHaveBeenCalledWith({ data: expect.objectContaining({ userId: 'u1' }) });
      expect(invites.acceptWithGoogle).toHaveBeenCalledWith('inv1', expect.objectContaining({ email: 'owner@example.com' }), 'u1');
    });
  });

  describe('finish', () => {
    const resolved = { status: 'ACCOUNT_CREATED', userId: 'u1' };
    it('opens a Google session (no forced authenticator) for an account without 2FA', async () => {
      const { service, prisma, auth, mfa } = setup(resolved); prisma.user.findUnique.mockResolvedValue({ id: 'u1', isActive: true, deletedAt: null, mfaEnabled: false, email: 'e' });
      await expect(service.finish('browser', {})).resolves.toMatchObject({ accessToken: 'a', mfaRequired: false });
      expect(auth.issueSessionForUser).toHaveBeenCalledWith('u1', { method: 'google' });
      expect(mfa.createLoginChallenge).not.toHaveBeenCalled();
    });
    it('an account with 2FA on always gets the authenticator challenge, never a session', async () => {
      const { service, prisma, auth, mfa } = setup(resolved); prisma.user.findUnique.mockResolvedValue({ id: 'u1', isActive: true, deletedAt: null, mfaEnabled: true, email: 'e' });
      await expect(service.finish('browser', {})).resolves.toMatchObject({ mfaRequired: true });
      expect(mfa.createLoginChallenge).toHaveBeenCalled();
      expect(auth.issueSessionForUser).not.toHaveBeenCalled();
    });
    it('issues at most one session per intent', async () => {
      const { service, prisma, auth } = setup(resolved); prisma.signupIntent.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.finish('browser', {})).rejects.toThrow('already processed');
      expect(auth.issueSessionForUser).not.toHaveBeenCalled();
    });
    it('refuses before the identity is resolved', async () => {
      const { service } = setup({ status: 'GOOGLE_AUTHENTICATED' });
      await expect(service.finish('browser', {})).rejects.toThrow('Finish Google sign-in first');
    });
  });
});
